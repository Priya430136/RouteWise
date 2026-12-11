"""Initial PostgreSQL migration creating risk_analyzedtrip table."""

from __future__ import annotations

import uuid

from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True

    dependencies: list[tuple[str, str]] = []

    operations = [
        migrations.CreateModel(
            name="AnalyzedTrip",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ("origin_label", models.CharField(max_length=255)),
                ("origin_short_name", models.CharField(max_length=128)),
                ("destination_label", models.CharField(max_length=255)),
                ("destination_short_name", models.CharField(max_length=128)),
                ("departure_time", models.DateTimeField()),
                ("load_weight_lbs", models.FloatField()),
                ("checkpoint_interval_miles", models.PositiveSmallIntegerField()),
                ("routing_provider", models.CharField(default="osrm", max_length=64)),
                ("recommended_route_id", models.CharField(blank=True, max_length=64, null=True)),
                (
                    "recommended_route_summary",
                    models.CharField(blank=True, default="", max_length=255),
                ),
                ("all_routes_unsafe", models.BooleanField(default=False)),
                ("request_payload", models.JSONField()),
                ("response_payload", models.JSONField()),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
            ],
            options={
                "ordering": ["-created_at"],
            },
        ),
        migrations.AddIndex(
            model_name="analyzedtrip",
            index=models.Index(fields=["-created_at"], name="risk_trip_created_idx"),
        ),
    ]
