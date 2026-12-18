"""Check Xfce's launcher preferences without starting a terminal or a provider."""
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

script = Path(__file__).resolve().parents[1] / "deploy/apps/orbit-assist"
assist = runpy.run_path(str(script))
preferred = assist["preferred_agent"]

with TemporaryDirectory() as folder, patch.dict(os.environ, HOME=folder, XDG_DATA_HOME=""):
    state = Path(folder) / ".local/share/orbitos"
    state.mkdir(parents=True)
    assert preferred() is None
    (state / "profile.json").write_text('{"providers":"Anthropic"}')
    assert preferred() == "claude"
    for saved, expected in [("codex", "codex"), ("none", None), ("bad", None)]:
        (state / "assist-provider").write_text(saved + "\n")
        assert preferred() == expected
    os.environ["XDG_DATA_HOME"] = folder
    override = Path(folder) / "orbitos"
    override.mkdir()
    (override / "profile.json").write_text('{"providers":"OpenAI,Anthropic"}')
    assert preferred() is None
    (override / "assist-provider").write_text("claude\n")
    assert preferred() == "claude"

print("PASS Xfce agent preferences, profile fallback and explicit clearing")

# No real accounts, browser or provider requests. Native Linux tests also use
# a real tmpfs mount and exercise the CLI status command with synthetic clients.
with TemporaryDirectory() as folder, patch.dict(os.environ, {"PATH": "/usr/bin:/bin"}, clear=True):
    root = Path(folder).resolve()
    runtime = root / "runtime"
    runtime.mkdir(mode=0o700)
    os.environ.update(HOME=str(root), XDG_RUNTIME_DIR=str(runtime))
    dev = runtime.stat().st_dev
    fixture = f"10 2 {os.major(dev)}:{os.minor(dev)} / {runtime} rw - tmpfs tmpfs rw"
    session = assist["session_environment"]
    with patch.object(Path, "read_text", return_value=fixture.replace("tmpfs", "ext4")):
        try:
            session("codex")
        except OSError:
            pass
        else:
            raise AssertionError("A persistent filesystem was accepted")
    assert Path.home() == root
    with patch.object(Path, "read_text", return_value=fixture), patch("os.umask"):
        (runtime / "orbit-claude").symlink_to(root)
        try:
            session("claude")
        except OSError:
            pass
        else:
            raise AssertionError("A redirected home was accepted")
        assert Path.home() == root
        session("codex")
        session("codex")
    home = runtime / "orbit-codex"
    assert Path.home() == home and os.environ["XAUTHORITY"] == str(root / ".Xauthority")
    assert (home / ".codex/config.toml").read_text().strip() == 'cli_auth_credentials_store = "file"'
    for key in ("CODEX_HOME", "CLAUDE_CONFIG_DIR", "XDG_DATA_HOME", "XDG_CONFIG_HOME",
                "XDG_STATE_HOME", "XDG_CACHE_HOME", "TMPDIR"):
        assert Path(os.environ[key]).is_relative_to(home)
    opener = os.environ["BROWSER"]
    assert shutil.which("xdg-open") == opener and Path(opener).resolve() == script
    with patch("subprocess.Popen") as popen:
        for url in ("http://example.invalid", "file:///home", "--help", "https://user@example.invalid"):
            try:
                assist["open_browser"](url)
            except SystemExit:
                pass
            else:
                raise AssertionError("Unsafe URL accepted")
        popen.assert_not_called()
        url = "https://example.invalid/authorize?client=demo&mode=test"
        with patch.object(sys, "argv", [opener, url]), patch("os.geteuid", return_value=1000):
            assist["main"]()
        argv = popen.call_args.args[0]
        assert argv[:3] == ["/usr/bin/firefox-esr", "--no-remote", "--profile"]
        assert Path(argv[3]).parent == home and argv[4:] == ["--private-window", url]
        for stream in ("stdin", "stdout", "stderr"):
            assert popen.call_args.kwargs[stream] == subprocess.DEVNULL

print("PASS Pages temporary assistant state and isolated Firefox launcher")
