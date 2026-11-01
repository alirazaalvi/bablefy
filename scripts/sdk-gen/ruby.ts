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
  class Client
    def initialize(api_key: ENV["BABLEFY_API_KEY"], base_url: ENV["BABLEFY_URL"] || DEFAULT_URL, timeout: 30, max_retries: 3)
      raise ArgumentError, "Pass api_key or set BABLEFY_API_KEY" if api_key.nil? || api_key.empty?

      @api_key = api_key
      @base_url = base_url.sub(%r{/+\\z}, "")
      @timeout = timeout
      @max_retries = max_retries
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

    def request(verb, path, query: nil, body: nil)
      uri = URI("#{@base_url}/api/public/v1#{path}")
      uri.query = URI.encode_www_form(query) unless query.nil? || query.empty?
      attempt = 0
      loop do
        begin
          response = perform(verb, uri, body)
        rescue SocketError, Errno::ECONNREFUSED, Errno::ECONNRESET, Net::OpenTimeout, Net::ReadTimeout => e
          if verb == :get && attempt < @max_retries
            sleep(delay(nil, attempt))
            attempt += 1
            next
          end
          raise Error.new(0, "Could not reach #{@base_url}: #{e.message}")
        end
        code = response.code.to_i
        return (response.body.to_s.empty? ? nil : JSON.parse(response.body)) if code < 400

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

    def perform(verb, uri, body)
      klass = { get: Net::HTTP::Get, post: Net::HTTP::Post, put: Net::HTTP::Put, patch: Net::HTTP::Patch, delete: Net::HTTP::Delete }.fetch(verb)
      req = klass.new(uri)
      req["Authorization"] = "Bearer #{@api_key}"
      req["Accept"] = "application/json"
      req["User-Agent"] = "bablefy-ruby/#{VERSION}"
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
