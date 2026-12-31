"""Launcher for Windows. Terminal examples in README.md."""
import argparse
import contextlib
import json
import os
import platform
import subprocess
import sys
import zipfile
from common import HERE, OUT, ROOT, git_head, now, read, save, source_id, trusted_file

ACTIONS = "start inspect validate audit parity baseline resume export stop".split()
CHOICES = dict(zip(map(str, range(1, 10)), ACTIONS))
STATE = OUT/"checkpoint.json"


@contextlib.contextmanager
def single_job():
    with (OUT/"job.lock").open("a+b") as f:
        try:
            if os.name == "nt":
                import msvcrt
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise RuntimeError("Another research job is active") from exc
        yield


def parity():
    cases = []
    for args in [["node", "scripts/test_three_bo.cjs"], ["node","scripts/test_swing_lab.cjs"],
                 ["node","scripts/test_intraday.cjs"], ["node","research/phase01/parity.cjs"],
                 ["node","research/phase01/test_live.mjs"],
                 [sys.executable, "research/phase01/test_research.py"]]:
        p = subprocess.run(args, cwd=ROOT, capture_output=True, text=True, encoding="utf-8",
                           errors="replace", timeout=150)
        print(args[-1], "PASS" if p.returncode == 0 else "FAIL")
        if p.returncode:
            print((p.stdout+p.stderr)[-1500:])
        cases.append({"suite": args[-1], "ok": p.returncode == 0})
    report = dict(at=now(), source=source_id(), cases=cases, ok=all(c["ok"] for c in cases))
    save(OUT/"parity.json", report)
    return report["ok"]


def export():
    # Never recursively archive scratch. No bars, trade tape, logs, paths or credentials.
    manifest = read(OUT/"manifest.json", {})
    allow = ["manifest", "validation", "trades", "parity", "baseline", "live", "reconciliation"]
    tmp = OUT/"evidence.zip.part"
    info = dict(at=now(), commit=git_head(), source=source_id(), python=platform.python_version(),
                omitted=[], included=[])
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for name in allow:
            p = OUT/(name+".json")
            if not trusted_file(p, OUT):
                info["omitted"].append(name)
                continue
            x = read(p)
            if ("id" in x and x["id"] != manifest.get("id")) or (
                    "source" in x and x["source"] != info["source"]):
                info["omitted"].append(name)
                continue
            if name == "validation":
                x.pop("calendar", None)
            z.writestr(p.name, json.dumps(x, allow_nan=False, separators=(",", ":")))
            info["included"].append(name)
        if not info["included"]:
            raise RuntimeError("No reports to export. Run evidence first.")
        z.writestr("run.json", json.dumps(info))
    final = OUT/"T1-evidence.zip"
    tmp.replace(final)
    print("Exported", final, info["included"])


def run(action, polls, direct):
    if action == "resume":
        state = read(STATE, {})
        if state.get("status") not in ("running", "interrupted", "failed"):
            print("No interrupted local job.")
            return
        action = state["job"]
        if action not in ("evidence","review","validate","audit","baseline","inspect","parity"):
            raise ValueError("Restart a timed benchmark explicitly during market hours")
        print("Resuming", action, "with matching content checkpoints")
    if action == "export":
        export()
        return
    if action == "live":
        cmd = ["node", str(HERE/"live.mjs"), str(polls)]
        if direct:
            cmd.append("--authorized-yahoo")
        subprocess.run(cmd, cwd=ROOT, check=True)
        return
    if action == "reconcile":
        import reconcile
        reconcile.run()
        return
    state = dict(job=action, status="running", started=now())
    save(STATE, state)
    try:
        import audit
        if action == "inspect":
            audit.inventory()
        elif action == "validate":
            audit.validate()
        elif action == "audit":
            audit.trade_audit()
        elif action == "parity":
            if not parity():
                raise RuntimeError("Parity failed")
        elif action in ("evidence","review"):
            m = audit.inventory()
            refs = None
            if action == "review":
                import references
                refs = references.acquire_missing()
            v = audit.validate(m)
            t = audit.trade_audit(m)
            import reconcile
            reconcile.run(m, refs)
            passed = parity()
            export()
            if (not passed or v["totals"].get("unreadable") or not t["books"]
                    or any("error" in b or any(k != "match" for k in b["replay_counts"])
                           for b in t["books"].values())):
                raise RuntimeError("Evidence exported with missing or failed checks. Review the ZIP.")
        elif action == "baseline":
            import baseline
            if not parity():
                raise RuntimeError("Blocked by parity failure")
            baseline.run()
            export()
        else:
            raise ValueError("Unknown action")
    except BaseException as exc:
        state["status"] = "interrupted" if isinstance(exc, KeyboardInterrupt) else "failed"
        raise
    else:
        state["status"] = "complete"
    finally:
        save(STATE, {**state, "updated": now()})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=[*CHOICES, *ACTIONS, "evidence", "review", "live", "reconcile"])
    parser.add_argument("--polls", type=int, choices=range(1, 376), metavar="1..375", default=10)
    parser.add_argument("--authorized-yahoo", action="store_true", help="Only with provider permission")
    args = parser.parse_args()
    action = CHOICES.get(args.action, args.action)
    if OUT.is_symlink() or OUT.resolve() != OUT:
        raise ValueError("Private output must be a local directory")
    OUT.mkdir(exist_ok=True)
    if action in ("start", "stop"):
        import service
        (service.start if action == "start" else service.stop)()
    else:
        with single_job():
            run(action, args.polls, args.authorized_yahoo)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit("Stopped. Use 7 to resume a local research job.")
    except Exception as e:
        sys.exit(f"{type(e).__name__}: {e}")
