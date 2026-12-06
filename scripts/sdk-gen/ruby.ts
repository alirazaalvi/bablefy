import { type Op, type Prop, snake, HEADER } from "./model";

function method(op: Op): string {
  const fields: Prop[] = op.body ?? op.query;
  const args = [
    ...op.pathParams.map((p) => snake(p)),
    ...fields.filter((f) => f.required).map((f) => `${snake(f.name)}:`),
    ...fields.filter((f) => !f.required).map((f) => `${snake(f.name)}: nil`),
  ].join(", ");
  const path = op.pathParams.reduce((s, p) => s.replace(`{${p}}`, `#{enc(${snake(p)})}`), op.path);
  const hash = `{ ${fields.map((f) => `"${f.name}" => ${snake(f.name)}`).join(", ")} }`;
  const where = op.body
    ? `, body: compact(${hash})`
    : op.query.length
      ? `, query: compact(${hash})`
      : "";
  const doc = [
    `    # ${op.summary}.`,
    ...fields
      .filter((f) => f.description || f.enum)
      .map(
        (f) =>
          `    #   ${snake(f.name)}: ${[f.description, f.enum ? `One of: ${f.enum.join(", ")}.` : ""].filter(Boolean).join(". ")}`,
      ),
  ].join("\n");
  return `${doc}
    def ${snake(op.id)}(${args})
      request(:${op.method.toLowerCase()}, "${path}"${where})
    end
`;
}

export function ruby(ops: Op[]): string {
  return `# ${HEADER}
# frozen_string_literal: true

require "json"
require "net/http"
require "uri"
require "cgi"

# Bablefy API client: manage projects, keys and translations from Ruby.
module Bablefy
  VERSION = "0.1.0"
  DEFAULT_URL = "https://bablefy.aliraza432.workers.dev"

  # The API answered with an error status (or could not be reached: status 0).
  class Error < StandardError
    attr_reader :status, :details

    def initialize(status, message, details = nil)
      super(status.zero? ? message : "#{status}: #{message}")
      @status = status
      @details = details
    end
  end

  # Client for an organization API key (Settings > API keys).
  #
  #   client = Bablefy::Client.new(api_key: "lk_...")
  #   client.each_key(project_id) { |key| puts key["name"] }
  #
  # Reads are cached the way HTTP says (RFC 9111): the server's ETag is sent back as If-None-Match and a 304 reuses the
  # stored body, a response is used without asking while its Cache-Control max-age lasts, and any write clears the
  # cache. Pass cache: false to turn it off; clear_cache empties it.
  class Client
    def initialize(api_key: ENV["BABLEFY_API_KEY"], base_url: ENV["BABLEFY_URL"], timeout: 30, max_retries: 3,
                   cache: true, cache_size: 256)
      raise ArgumentError, "Pass api_key or set BABLEFY_API_KEY" if api_key.nil? || api_key.empty?

      mode = ENV["BABLEFY_DEPLOYMENT_MODE"]
      raise ArgumentError, "BABLEFY_DEPLOYMENT_MODE must be hosted or self-hosted" unless mode.nil? || mode.empty? || ["hosted", "self-hosted"].include?(mode)
      raise ArgumentError, "Self-hosted mode requires an explicit destination URL" if mode == "self-hosted" && (base_url.nil? || base_url.empty?)
      raise ArgumentError, "Select hosted mode explicitly or provide an explicit destination URL" if (base_url.nil? || base_url.empty?) && mode != "hosted"
      base_url = DEFAULT_URL if base_url.nil? || base_url.empty?
      begin
        destination = URI.parse(base_url)
        local = ["localhost", "127.0.0.1", "::1", "[::1]"].include?(destination.host)
        valid = destination.host && !destination.userinfo && !destination.query && !destination.fragment && (destination.scheme == "https" || (destination.scheme == "http" && local))
        raise URI::InvalidURIError unless valid
      rescue URI::InvalidURIError
        raise ArgumentError, "Destination must be HTTPS without credentials, query or fragment (HTTP is allowed for localhost)"
      end
      @api_key = api_key
      @base_url = base_url.sub(%r{/+\\z}, "")
      @timeout = timeout
      @max_retries = max_retries
      @cache_enabled = cache && cache_size.positive?
      @cache_size = cache_size
      @cache = {} # url => { etag:, body:, stored_at:, max_age: }; a Hash keeps insertion order, oldest first
      @cache_mutex = Mutex.new
      @clock = -> { Process.clock_gettime(Process::CLOCK_MONOTONIC) }
    end

    # Forgets every stored response.
    def clear_cache
      @cache_mutex.synchronize { @cache.clear }
    end

    # Yields every key of a project, following the cursor until the last page.
    def each_key(project_id, **query)
      return enum_for(:each_key, project_id, **query) unless block_given?

      cursor = nil
      loop do
        page = list_keys(project_id, cursor: cursor, **query)
        page["keys"].each { |key| yield key }
        cursor = page["next_cursor"]
        break if cursor.nil? || cursor.empty?
      end
    end

${ops.map(method).join("\n")}
    private

    def enc(value)
      CGI.escape(value.to_s).gsub("+", "%20")
    end

    def compact(hash)
      hash.reject { |_, v| v.nil? }
    end

    def parse(text)
      text.to_s.empty? ? nil : JSON.parse(text)
    end

    def cache_fetch(key)
      return nil unless @cache_enabled

      @cache_mutex.synchronize do
        entry = @cache.delete(key)
        @cache[key] = entry if entry # most recently used goes last
        entry
      end
    end

    def cache_store(key, etag, body, cache_control)
      return unless @cache_enabled && etag && !etag.empty? && !cache_control.to_s.downcase.include?("no-store")

      max_age = cache_control.to_s[/(?:^|[\\s,])max-age=(\\d+)/i, 1].to_i
      @cache_mutex.synchronize do
        @cache.delete(key)
        @cache[key] = { etag: etag, body: body, stored_at: @clock.call, max_age: max_age }
        @cache.shift while @cache.size > @cache_size
      end
    end

    def request(verb, path, query: nil, body: nil)
      uri = URI("#{@base_url}/api/public/v1#{path}")
      uri.query = URI.encode_www_form(query) unless query.nil? || query.empty?
      cached = verb == :get ? cache_fetch(uri.to_s) : nil
      extra = {}
      if cached
        return parse(cached[:body]) if cached[:max_age].positive? && @clock.call - cached[:stored_at] < cached[:max_age]

        extra["If-None-Match"] = cached[:etag]
      end
      attempt = 0
      loop do
        begin
          response = perform(verb, uri, body, extra)
        rescue SocketError, Errno::ECONNREFUSED, Errno::ECONNRESET, Net::OpenTimeout, Net::ReadTimeout => e
          if verb == :get && attempt < @max_retries
            sleep(delay(nil, attempt))
            attempt += 1
            next
          end
          raise Error.new(0, "Could not reach #{@base_url}: #{e.message}")
        end
        code = response.code.to_i
        if code == 304 && cached
          # Unchanged: keep the stored body and start its freshness over (RFC 9111: a 304 without Cache-Control keeps
          # the lifetime the stored response had).
          cache_store(uri.to_s, cached[:etag], cached[:body], response["Cache-Control"] || "max-age=#{cached[:max_age]}")
          return parse(cached[:body])
        end
        if code < 400
          if verb == :get
            cache_store(uri.to_s, response["ETag"], response.body.to_s, response["Cache-Control"])
          else
            clear_cache # a write may change anything we have stored
          end
          return parse(response.body)
        end

        retriable = code == 429 || (code >= 500 && %i[get put delete].include?(verb))
        if retriable && attempt < @max_retries
          sleep(delay(response["Retry-After"], attempt))
          attempt += 1
          next
        end
        payload = begin
          JSON.parse(response.body.to_s)
        rescue JSON::ParserError
          {}
        end
        raise Error.new(code, payload["error"] || response.message, payload["details"])
      end
    end

    def perform(verb, uri, body, extra = {})
      klass = { get: Net::HTTP::Get, post: Net::HTTP::Post, put: Net::HTTP::Put, patch: Net::HTTP::Patch, delete: Net::HTTP::Delete }.fetch(verb)
      req = klass.new(uri)
      req["Authorization"] = "Bearer #{@api_key}"
      req["Accept"] = "application/json"
      req["User-Agent"] = "bablefy-ruby/#{VERSION}"
      extra.each { |name, value| req[name] = value }
      unless body.nil?
        req["Content-Type"] = "application/json"
        req.body = JSON.generate(body)
      end
      Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", open_timeout: @timeout, read_timeout: @timeout) do |http|
        http.request(req)
      end
    end

    def delay(retry_after, attempt)
      return [retry_after.to_f, 30.0].min if retry_after && retry_after.to_f.positive?

      [0.5 * (2**attempt), 8.0].min
    end
  end
end
`;
}
