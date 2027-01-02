from datetime import date

from breachgazette.publish.builder import _latest_date


def test_notice_window_ignores_incident_and_source_edits(notification_factory) -> None:
    record = notification_factory()
    assert _latest_date(record) == "0001-01-01"
    for meaning, day in (
        ("source_update_date", 9),
        ("public_notification_date", 6),
        ("regulator_submission_date", 2),
    ):
        record.dates.append(
            record.dates[0].model_copy(
                update={"meaning": meaning, "normalized_date": date(2026, 1, day)}
            )
        )
    assert _latest_date(record) == "2026-01-02"
    record.dates.pop()
    assert _latest_date(record) == "2026-01-06"
