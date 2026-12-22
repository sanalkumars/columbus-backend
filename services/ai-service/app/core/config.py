from functools import lru_cache
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    env: str = "development"
    log_level: str = "INFO"

    # where to fetch auth-service's public signing keys
    jwks_url: str
    jwt_issuer: str
    jwt_audience: str

    # postgresql+asyncpg://user:password@host:port/database
    database_url: str

    # which implementation handles generation and embeddings
    llm_provider: Literal["gemini", "anthropic", "bedrock"] = "gemini"
    embedding_provider: Literal["gemini", "bedrock"] = "gemini"

    gemini_api_key: SecretStr | None = None  # SecretStr never shows up in logs or repr
    gemini_chat_model: str = "gemini-3.7-flash"
    gemini_embed_model: str = "gemini-embedding-001"

    # must match the Pinecone index dimension (created in round D)
    embedding_dim: int = 768

    @property
    def is_production(self) -> bool:
        return self.env == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment