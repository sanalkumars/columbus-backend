class LLMError(Exception):
    """Base class. Messages are generic and safe to show to a user."""


class LLMConfigError(LLMError):
    """Missing or invalid configuration, such as an absent API key."""


class LLMRateLimited(LLMError):
    """The provider is throttling us (HTTP 429)."""


class LLMUnavailable(LLMError):
    """Timeouts, network failures and provider 5xx errors. Worth retrying."""


class LLMRequestError(LLMError):
    """The provider rejected the request (bad model, bad key, invalid input). Not worth retrying."""