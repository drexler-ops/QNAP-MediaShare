from datetime import datetime, timedelta

from app.dedup.dateflags import classify

T = datetime(2019, 4, 15, 5, 57)


def row(i, t, model="iPhone", make="Apple", sha=None, takeout=None, dto=True, shift=None):
    return (i, t, make, model, sha or f"s{i}", takeout, dto, shift)


def test_takeout_batch_and_clock():
    rows = [row(1, T, takeout="date from x.json")]
    # 70 different photos in one minute -> an import batch, plus quieter neighbouring minutes of the run
    rows += [row(100 + i, T + timedelta(minutes=10, seconds=i % 60), model="iPad") for i in range(70)]
    rows += [row(300 + i, T + timedelta(minutes=11, seconds=i)) for i in range(6)]
    # normal day: 10 photos spread over an afternoon
    rows += [row(400 + i, datetime(2019, 5, 1, 14) + timedelta(minutes=20 * i)) for i in range(10)]
    # a camera whose shots are mostly at night -> only its night shots are flagged
    for i in range(300):
        hour = 3 if i < 200 else 15
        rows.append(row(1000 + i, datetime(2008, 1, 1 + i % 28, hour, i % 60), model="EOS 20D", make="Canon"))
    flags = classify(rows)
    assert flags[1] == "takeout"
    assert all(flags[100 + i] == "batch" for i in range(70))
    assert all(flags[300 + i] == "batch" for i in range(6))
    assert not any(400 + i in flags for i in range(10))
    assert sum(1 for i in range(300) if flags.get(1000 + i) == "clock") == 200


def test_adjusted_files_are_never_flagged():
    rows = [row(1, T, takeout="date from x.json", shift=3600)]
    assert classify(rows) == {}
