"""Regression tests for scripts/build_app.mjs replacing legacy apply_*.py patchers."""
import json
import pathlib
import re
import subprocess
import tempfile


ROOT = pathlib.Path(__file__).resolve().parent.parent


def test_build_app_modes():
    with tempfile.TemporaryDirectory() as tmp:
        eod_dir = pathlib.Path(tmp) / "eod-site"
        personal_dir = pathlib.Path(tmp) / "personal-site"

        subprocess.run(
            ["node", str(ROOT / "scripts" / "build_app.mjs"), str(eod_dir), "--mode", "eod"],
            check=True,
            cwd=ROOT,
        )
        subprocess.run(
            ["node", str(ROOT / "scripts" / "build_app.mjs"), str(personal_dir), "--mode", "personal"],
            check=True,
            cwd=ROOT,
        )

        eod_html = (eod_dir / "index.html").read_text(encoding="utf-8")
        personal_html = (personal_dir / "index.html").read_text(encoding="utf-8")

        # 1. Tiny clean HTML shell with zero embedded blobs
        assert len(eod_html.encode("utf-8")) < 40_000, f"Unexpected HTML bloat: {len(eod_html)}"
        assert "const mcapitalData=" not in eod_html and "const mcFull=" not in eod_html

        # 2. Hashed CSS, Core JS, and lazy chunk manifest
        assert re.search(r'\./assets/app\.[a-f0-9]+\.css', eod_html)
        assert re.search(r'\./assets/app-core\.[a-f0-9]+\.js', eod_html)
        m_chunks = re.search(r"window\.__BC_CHUNKS\s*=\s*(\{[^}]+\})", eod_html)
        assert m_chunks, "Missing window.__BC_CHUNKS manifest in built HTML"
        chunks = json.loads(m_chunks.group(1))
        for key in ("chart", "discovery", "intraday", "markets", "research", "quant"):
            assert key in chunks, f"Missing chunk {key}"
            assert (eod_dir / chunks[key].lstrip("./")).is_file(), f"Missing built file for {key}"

        # 3. EOD vs Personal mode boundaries
        assert "window.__BC_DISABLE_YAHOO_QUOTES=true;" in eod_html
        assert "window.__BC_DISABLE_YAHOO_QUOTES=true;" not in personal_html

        core_eod = next((eod_dir / "assets").glob("app-core.*.js")).read_text(encoding="utf-8")
        core_personal = next((personal_dir / "assets").glob("app-core.*.js")).read_text(encoding="utf-8")
        assert "api.tejhq.dev/v1/" not in core_eod
        assert "eod-client" in core_eod or "window.__t1HasCachedServerEod" in core_eod
        assert "function workerMain()" in core_personal

        # 4. Sync control anchor preserved for eod_client.js
        assert 'id="syncAnchor"' in eod_html

        # 5. CSS preserves light & dark design tokens cleanly
        css_text = next((eod_dir / "assets").glob("app.*.css")).read_text(encoding="utf-8")
        assert ':root[data-theme="dark"]' in css_text and ':root[data-theme="light"]' in css_text
        assert "#bcShellLayout" in css_text

        # 6. Service Worker precache stamped cleanly
        sw_text = (eod_dir / "sw.js").read_text(encoding="utf-8")
        assert "__BC_CACHE_VERSION__" not in sw_text and "__BC_PRECACHE_LIST__" not in sw_text
        for chunk_path in chunks.values():
            assert chunk_path in sw_text, f"{chunk_path} missing from sw.js precache"
        for font in ("dm-sans", "plex-mono-400", "plex-mono-500", "plex-mono-600"):
            asset = f"fonts/{font}.woff2"
            assert f"../{asset}" in css_text and f"./{asset}" in sw_text
            for site in (eod_dir, personal_dir):
                assert (site / asset).read_bytes()[:4] == b"wOF2"


if __name__ == "__main__":
    test_build_app_modes()
    print("build_app.mjs bundle & mode checks passed.")
