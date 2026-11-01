# frozen_string_literal: true

require "minitest/autorun"
require "webrick"
require "json"
require_relative "../lib/bablefy"

# A throwaway API: records requests and replays queued responses.
class FakeApi
  attr_reader :requests, :responses, :url

  def initialize
    @requests = []
    @responses = []
    @server = WEBrick::HTTPServer.new(Port: 0, BindAddress: "127.0.0.1", Logger: WEBrick::Log.new(File::NULL), AccessLog: [])
    @server.mount_proc("/") do |req, res|
      @requests << { method: req.request_method, path: req.unparsed_uri, headers: req.header, body: req.body }
      status, payload, headers = @responses.shift || [200, {}, {}]
      res.status = status
      res["Content-Type"] = "application/json"
      headers.each { |k, v| res[k] = v }
      res.body = JSON.generate(payload)
    end
    @url = "http://127.0.0.1:#{@server.listeners.first.addr[1]}"
    @thread = Thread.new { @server.start }
    sleep 0.01 until @server.status == :Running
  end

  def close
    @server.shutdown
    @thread.join
  end
end

class ClientTest < Minitest::Test
  def setup
    @api = FakeApi.new
    @client = Bablefy::Client.new(api_key: "lk_test", base_url: @api.url, max_retries: 2)
  end

  def teardown
    @api.close
  end

  def test_requires_a_key
    assert_raises(ArgumentError) { Bablefy::Client.new(api_key: "") }
  end

  def test_sends_the_key_and_encodes_path_and_query
    @api.responses << [200, { "keys" => [], "next_cursor" => nil }, {}]
    @client.list_keys("a/b c", environment: "staging", limit: 5)
    r = @api.requests.first
    assert_equal "GET", r[:method]
    assert_equal "/api/public/v1/projects/a%2Fb%20c/keys?environment=staging&limit=5", r[:path]
    assert_equal ["Bearer lk_test"], r[:headers]["authorization"]
    assert_match(/\Abablefy-ruby\//, r[:headers]["user-agent"].first)
  end

  def test_omits_unset_options
    @client.export_file("p1", locale: "es", all: true)
    assert_equal "/api/public/v1/projects/p1/export?locale=es&all=true", @api.requests.first[:path]
  end

  def test_sends_a_json_body
    @api.responses << [201, { "id" => "k1" }, {}]
    out = @client.import_file("p1", locale: "es", format: "json", filename: "es.json", text: "{}")
    assert_equal({ "id" => "k1" }, out)
    r = @api.requests.first
    assert_equal "POST", r[:method]
    assert_equal({ "locale" => "es", "format" => "json", "filename" => "es.json", "text" => "{}" }, JSON.parse(r[:body]))
  end

  def test_raises_with_status_message_and_details
    @api.responses << [400, { "error" => "Invalid request", "details" => ["locale: required"] }, {}]
    e = assert_raises(Bablefy::Error) { @client.pre_translate("p1") }
    assert_equal 400, e.status
    assert_equal ["locale: required"], e.details
    assert_equal 1, @api.requests.size
  end

  def test_retries_rate_limits_and_server_errors_on_safe_calls
    @api.responses.concat([[429, { "error" => "slow" }, { "Retry-After" => "0" }], [503, { "error" => "x" }, {}], [200, { "projects" => [] }, {}]])
    assert_equal({ "projects" => [] }, @client.list_projects)
    assert_equal 3, @api.requests.size
  end

  def test_does_not_retry_a_failed_post
    @api.responses.concat([[500, { "error" => "boom" }, {}], [200, { "id" => "x" }, {}]])
    assert_raises(Bablefy::Error) { @client.create_key("p1", name: "a", source_text: "A") }
    assert_equal 1, @api.requests.size
  end

  def test_each_key_follows_the_cursor
    @api.responses.concat([[200, { "keys" => [{ "name" => "a" }, { "name" => "b" }], "next_cursor" => "c1" }, {}],
                           [200, { "keys" => [{ "name" => "c" }], "next_cursor" => nil }, {}]])
    assert_equal %w[a b c], @client.each_key("p1", limit: 2).map { |k| k["name"] }
    assert_includes @api.requests[1][:path], "cursor=c1"
  end

  def test_unreachable_server_is_an_error
    client = Bablefy::Client.new(api_key: "k", base_url: "http://127.0.0.1:1", max_retries: 0, timeout: 1)
    e = assert_raises(Bablefy::Error) { client.list_projects }
    assert_equal 0, e.status
  end
end
