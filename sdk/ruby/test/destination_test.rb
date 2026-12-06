require 'minitest/autorun'
require_relative '../lib/bablefy'

class DestinationTest < Minitest::Test
  def test_self_hosted_requires_an_explicit_destination
    old_mode, old_url = ENV['BABLEFY_DEPLOYMENT_MODE'], ENV['BABLEFY_URL']
    ENV['BABLEFY_DEPLOYMENT_MODE'] = 'self-hosted'
    ENV.delete('BABLEFY_URL')
    error = assert_raises(ArgumentError) { Bablefy::Client.new(api_key: 'lk_test') }
    assert_match(/explicit.*(destination|address|url)/i, error.message)
  ensure
    ENV['BABLEFY_DEPLOYMENT_MODE'] = old_mode
    ENV['BABLEFY_URL'] = old_url
  end
  def test_hosted_default_requires_explicit_profile
    old_mode, old_url = ENV['BABLEFY_DEPLOYMENT_MODE'], ENV['BABLEFY_URL']
    ENV.delete('BABLEFY_DEPLOYMENT_MODE')
    ENV.delete('BABLEFY_URL')
    error = assert_raises(ArgumentError) { Bablefy::Client.new(api_key: 'lk_test') }
    assert_match(/explicit.*(destination|profile)/i, error.message)
    ENV['BABLEFY_DEPLOYMENT_MODE'] = 'hosted'
    assert_instance_of(Bablefy::Client, Bablefy::Client.new(api_key: 'lk_test'))
    ENV['BABLEFY_URL'] = ''
    assert_equal(Bablefy::DEFAULT_URL, Bablefy::Client.new(api_key: 'lk_test').instance_variable_get(:@base_url))
  ensure
    ENV['BABLEFY_DEPLOYMENT_MODE'] = old_mode
    ENV['BABLEFY_URL'] = old_url
  end
  def test_rejects_insecure_or_credential_bearing_destinations
    ['http://remote.example', 'https://user:secret@example.com'].each do |url|
      error = assert_raises(ArgumentError) { Bablefy::Client.new(api_key: 'lk_test', base_url: url) }
      refute_includes(error.message, 'secret')
    end
  end

end
