from functools import lru_cache
from typing import Literal

from pydantic import SecretStr,Field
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

        # file storage
    aws_region: str = "ap-south-1"
    aws_access_key_id: SecretStr | None = None  # unset in AWS, where the task role is used
    aws_secret_access_key: SecretStr | None = None
    s3_bucket: str | None = None
    max_upload_mb: int = Field(default=20, ge=1, le=100)

        # vector store
    pinecone_api_key: SecretStr | None = None
    pinecone_cloud: str = "aws"
    pinecone_region: str = "us-east-1"  # the Starter plan only allows us-east-1

    # background jobs
    redis_url: str = "redis://localhost:6379/0"

    @property
    def is_production(self) -> bool:
        return self.env == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment