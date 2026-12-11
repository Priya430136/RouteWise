"""
Django settings for RouteWise — Weather-Aware Truck Routing.

All secrets and environment-specific settings are loaded from environment
variables (via `.env` in local development). Never hardcode credentials.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _parse_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_csv(value: str | None, default: list[str]) -> list[str]:
    if not value:
        return default
    return [item.strip() for item in value.split(",") if item.strip()]


def _parse_database_url(database_url: str, ssl_mode: str | None) -> dict[str, Any]:
    """Parse standard postgresql://DATABASE_URL into Django DATABASES config."""
    parsed = urlparse(database_url)
    if parsed.scheme not in {"postgres", "postgresql"}:
        raise RuntimeError(
            "Unsupported DATABASE_URL scheme. RouteWise requires PostgreSQL (postgresql://...)."
        )

    query_params = parse_qs(parsed.query)
    resolved_sslmode = (
        query_params.get("sslmode", [None])[0]
        or ssl_mode
        or ("require" if not DEBUG else "prefer")
    )

    options: dict[str, Any] = {}
    if resolved_sslmode:
        options["sslmode"] = resolved_sslmode

    return {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": unquote(parsed.path.lstrip("/")),
        "USER": unquote(parsed.username or ""),
        "PASSWORD": unquote(parsed.password or ""),
        "HOST": parsed.hostname or "localhost",
        "PORT": str(parsed.port or 5432),
        "CONN_MAX_AGE": int(os.getenv("POSTGRES_CONN_MAX_AGE", "60")),
        "CONN_HEALTH_CHECKS": True,
        "OPTIONS": options,
    }


ENVIRONMENT: str = os.getenv("DJANGO_ENVIRONMENT", "development").strip().lower()
DEBUG: bool = _parse_bool(os.getenv("DJANGO_DEBUG"), default=False)
SECRET_KEY: str = os.getenv(
    "DJANGO_SECRET_KEY",
    "django-insecure-local-dev-only-set-DJANGO_SECRET_KEY-in-env",
)

if not DEBUG and SECRET_KEY.startswith("django-insecure-"):
    raise RuntimeError("DJANGO_SECRET_KEY must be set when DJANGO_DEBUG is False.")

ALLOWED_HOSTS: list[str] = _parse_csv(
    os.getenv("DJANGO_ALLOWED_HOSTS"),
    default=["localhost", "127.0.0.1"],
)

INSTALLED_APPS: list[str] = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # Third-party
    "rest_framework",
    "corsheaders",
    # Local apps
    "apps.health",
    "apps.routing",
    "apps.weather",
    "apps.risk",
    "apps.monitoring",
]

MIDDLEWARE: list[str] = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES: list[dict[str, Any]] = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.middleware.MessageMiddleware",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

# PostgreSQL database configuration (supports DATABASE_URL or discrete POSTGRES_* env vars)
USE_SQLITE_FOR_TESTS: bool = _parse_bool(os.getenv("DJANGO_USE_SQLITE_FOR_TESTS"), default=False)
DATABASE_URL: str = os.getenv("DATABASE_URL", "").strip()
POSTGRES_SSLMODE: str = os.getenv("POSTGRES_SSLMODE", "").strip()

if USE_SQLITE_FOR_TESTS:
    DATABASES: dict[str, dict[str, Any]] = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "test_db.sqlite3",
        }
    }
elif DATABASE_URL:
    DATABASES = {
        "default": _parse_database_url(DATABASE_URL, POSTGRES_SSLMODE or None),
    }
else:
    pg_options: dict[str, Any] = {}
    if POSTGRES_SSLMODE:
        pg_options["sslmode"] = POSTGRES_SSLMODE
    elif not DEBUG and ENVIRONMENT == "production":
        pg_options["sslmode"] = "require"

    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": os.getenv("POSTGRES_DB", "routewise"),
            "USER": os.getenv("POSTGRES_USER", "routewise_user"),
            "PASSWORD": os.getenv("POSTGRES_PASSWORD", ""),
            "HOST": os.getenv("POSTGRES_HOST", "localhost"),
            "PORT": os.getenv("POSTGRES_PORT", "5432"),
            "CONN_MAX_AGE": int(os.getenv("POSTGRES_CONN_MAX_AGE", "60")),
            "CONN_HEALTH_CHECKS": True,
            "OPTIONS": pg_options,
        }
    }

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# CORS & CSRF configuration (explicit origin allowlist — never wildcard in production)
CORS_ALLOWED_ORIGINS: list[str] = _parse_csv(
    os.getenv("CORS_ALLOWED_ORIGINS"),
    default=["http://localhost:3000", "http://127.0.0.1:3000"],
)
CORS_ALLOW_CREDENTIALS = False
CORS_ALLOW_METHODS = ["GET", "POST", "OPTIONS"]
CORS_ALLOW_HEADERS = ["accept", "content-type", "origin", "x-requested-with"]

CSRF_TRUSTED_ORIGINS: list[str] = _parse_csv(
    os.getenv("CSRF_TRUSTED_ORIGINS"),
    default=CORS_ALLOWED_ORIGINS,
)

# HTTP & Transport Security Settings
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
X_FRAME_OPTIONS = "DENY"
DATA_UPLOAD_MAX_MEMORY_SIZE = 2 * 1024 * 1024  # 2 MB request body limit

if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = _parse_bool(os.getenv("DJANGO_SECURE_SSL_REDIRECT"), default=True)
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = int(os.getenv("DJANGO_SECURE_HSTS_SECONDS", "31536000"))
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True

# Django REST Framework configuration
ENABLE_THROTTLING = _parse_bool(
    os.getenv("DJANGO_ENABLE_THROTTLING"),
    default=(not DEBUG and not USE_SQLITE_FOR_TESTS),
)

REST_FRAMEWORK: dict[str, Any] = {
    "DEFAULT_RENDERER_CLASSES": [
        "rest_framework.renderers.JSONRenderer",
    ],
    "DEFAULT_PARSER_CLASSES": [
        "rest_framework.parsers.JSONParser",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.AllowAny",
    ],
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_THROTTLE_CLASSES": (
        ["rest_framework.throttling.AnonRateThrottle"] if ENABLE_THROTTLING else []
    ),
    "DEFAULT_THROTTLE_RATES": {
        "anon": os.getenv("DJANGO_API_THROTTLE_RATE", "60/min"),
    },
}

CACHES: dict[str, dict[str, Any]] = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "routewise-weather-cache",
        "TIMEOUT": int(os.getenv("WEATHER_CACHE_TTL_SECONDS", "900")),
    }
}

LOGGING: dict[str, Any] = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "structured": {
            "format": "[%(asctime)s] %(levelname)s %(name)s: %(message)s",
        },
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "structured",
        },
    },
    "root": {
        "handlers": ["console"],
        "level": os.getenv("DJANGO_LOG_LEVEL", "INFO"),
    },
}

# Central RouteWise domain & integration configuration
MAPBOX_TOKEN = os.getenv("MAPBOX_ACCESS_TOKEN", "").strip()
ROUTING_PROVIDER = os.getenv("ROUTING_PROVIDER", "").strip().lower() or (
    "mapbox" if MAPBOX_TOKEN else "osrm"
)

ROUTEWISE_CONFIG: dict[str, Any] = {
    "SERVICE_NAME": "routewise-api",
    "API_VERSION": "1.0.0",
    "ROUTING_PROVIDER": ROUTING_PROVIDER,
    "MAPBOX_ACCESS_TOKEN": MAPBOX_TOKEN,
    "OPEN_METEO_BASE_URL": os.getenv(
        "OPEN_METEO_BASE_URL",
        "https://api.open-meteo.com/v1/forecast",
    ),
    "WEATHER_CACHE_TTL_SECONDS": int(os.getenv("WEATHER_CACHE_TTL_SECONDS", "900")),
    "SUPPORTED_INTERVAL_MILES": (10, 25, 50),
    "HEATMAP_FORECAST_HOURS": 48,
    "MAX_ROUTE_ALTERNATIVES": 3,
}
