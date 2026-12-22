import os

import pytest


@pytest.fixture(autouse=True)
def _reset_fish_pause():
    """fish_voice._pause_until[0] is set for real by any failure path in fish_voice.synthesize (HTTP error,
    network error) and is not test-local state, so one test's simulated Fish Audio failure can otherwise leave
    the next test's real call looking "paused" for up to 900 real seconds -- reset it before every test."""
    import fish_voice
    fish_voice._pause_until[0] = 0.0
    yield
    fish_voice._pause_until[0] = 0.0


# The project's real .env holds a real Fish Audio key. Tests must never read it or call the network with it: an empty value
# counts as "already set", so the .env reader leaves it alone. (tests/test_fish.py sets its own fake key on purpose; a real
# e2e run that genuinely needs Fish Audio -- see test_bootstrap.py's test_readiness_runs_real_inference_and_fails_closed --
# reads MINDSENCE_REAL_FISH_API_KEY instead, a separate var this file never touches, so it stays opt-in.)
os.environ["FISH_API_KEY"] = ""
