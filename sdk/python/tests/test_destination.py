import os
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from bablefy import Bablefy

class DestinationTest(unittest.TestCase):
    def test_self_hosted_requires_an_explicit_destination(self):
        with patch.dict(os.environ, {'BABLEFY_DEPLOYMENT_MODE': 'self-hosted'}, clear=True):
            with self.assertRaisesRegex(ValueError, 'explicit.*(destination|address|url)'):
                Bablefy(api_key='lk_test')

    def test_hosted_default_requires_explicit_profile(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError, 'hosted.*explicit|explicit.*destination'):
                Bablefy(api_key='lk_test')
        with patch.dict(os.environ, {'BABLEFY_DEPLOYMENT_MODE': 'hosted'}, clear=True):
            self.assertEqual(Bablefy(api_key='lk_test').base_url, 'https://bablefy.aliraza432.workers.dev')

    def test_rejects_insecure_or_credential_bearing_destinations(self):
        with patch.dict(os.environ, {'BABLEFY_DEPLOYMENT_MODE': 'self-hosted'}, clear=True):
            for url in ('http://remote.example', 'https://user:secret@example.com'):
                with self.assertRaises(ValueError) as error:
                    Bablefy(api_key='lk_test', base_url=url)
                self.assertNotIn('secret', str(error.exception))
