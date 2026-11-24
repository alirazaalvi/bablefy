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
      res.body = status == 304 ? "" : JSON.generate(payload)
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

# Reads are cached the way HTTP says: validators, freshness, and invalidation by writes.
class CacheTest < Minitest::Test
  def setup
    @api = FakeApi.new
    @client = Bablefy::Client.new(api_key: "lk_test", base_url: @api.url, max_retries: 0)
    @now = 1000.0
    @client.instance_variable_set(:@clock, -> { @now })
  end

  def teardown
    @api.close
  end

  def sent(index)
    @api.requests[index][:headers]["if-none-match"]&.first
  end

  def test_revalidates_with_if_none_match_and_reuses_the_body_on_304
    @api.responses.concat([[200, { "projects" => [{ "id" => "a" }] }, { "ETag" => '"v1"' }], [304, nil, { "ETag" => '"v1"' }]])
    first = @client.list_projects
    second = @client.list_projects
    assert_equal first, second
    assert_equal({ "projects" => [{ "id" => "a" }] }, first)
    assert_nil sent(0)
    assert_equal '"v1"', sent(1)
  end

  def test_a_changed_resource_replaces_the_stored_copy
    @api.responses.concat([[200, { "n" => 1 }, { "ETag" => '"v1"' }], [200, { "n" => 2 }, { "ETag" => '"v2"' }], [304, nil, {}]])
    assert_equal({ "n" => 1 }, @client.list_projects)
    assert_equal({ "n" => 2 }, @client.list_projects)
    assert_equal({ "n" => 2 }, @client.list_projects)
    assert_equal '"v2"', sent(2)
  end

  def test_a_fresh_response_is_used_without_a_request
    @api.responses.concat([[200, { "n" => 1 }, { "ETag" => '"v1"', "Cache-Control" => "private, max-age=60" }], [304, nil, {}]])
    @client.list_projects
    @now += 30
    assert_equal({ "n" => 1 }, @client.list_projects)
    assert_equal 1, @api.requests.size
    @now += 40 # stale: a conditional request, whose 304 makes it fresh again
    assert_equal({ "n" => 1 }, @client.list_projects)
    assert_equal 2, @api.requests.size
    assert_equal '"v1"', sent(1)
    @now += 10
    @client.list_projects
    assert_equal 2, @api.requests.size
  end

  def test_a_write_clears_everything_stored
    @api.responses.concat([[200, { "n" => 1 }, { "ETag" => '"v1"' }], [201, { "id" => "k" }, {}], [200, { "n" => 2 }, { "ETag" => '"v2"' }]])
    @client.list_projects
    @client.create_key("p1", name: "a.b")
    assert_equal({ "n" => 2 }, @client.list_projects)
    assert_nil sent(2)
  end

  def test_responses_without_a_validator_or_with_no_store_are_not_kept
    @api.responses.concat([[200, { "n" => 1 }, {}], [200, { "n" => 2 }, { "ETag" => '"v"', "Cache-Control" => "no-store" }], [200, { "n" => 3 }, {}]])
    3.times { @client.list_projects }
    assert_equal [nil, nil, nil], (0..2).map { |i| sent(i) }
  end

  def test_callers_cannot_change_what_is_stored
    @api.responses.concat([[200, { "items" => [1] }, { "ETag" => '"v1"' }], [304, nil, {}]])
    @client.list_projects["items"] << 99
    assert_equal({ "items" => [1] }, @client.list_projects)
  end

  def test_urls_are_cached_separately_and_the_cache_is_bounded
    client = Bablefy::Client.new(api_key: "k", base_url: @api.url, max_retries: 0, cache_size: 1)
    @api.responses.concat([[200, { "p" => "a" }, { "ETag" => '"a"' }], [200, { "p" => "b" }, { "ETag" => '"b"' }], [200, { "p" => "a" }, { "ETag" => '"a"' }]])
    client.get_project("a")
    client.get_project("b") # evicts "a"
    client.get_project("a")
    assert_equal [nil, nil, nil], (0..2).map { |i| sent(i) }
  end

  def test_can_be_turned_off_and_cleared
    off = Bablefy::Client.new(api_key: "k", base_url: @api.url, max_retries: 0, cache: false)
    @api.responses.concat([[200, { "n" => 1 }, { "ETag" => '"v1"' }], [200, { "n" => 1 }, { "ETag" => '"v1"' }]])
    2.times { off.list_projects }
    assert_nil sent(1)
    @api.responses.concat([[200, { "n" => 1 }, { "ETag" => '"v1"' }], [200, { "n" => 1 }, { "ETag" => '"v1"' }]])
    @client.list_projects
    @client.clear_cache
    @client.list_projects
    assert_nil sent(3)
  end
end
