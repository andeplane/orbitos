"""Check Xfce's launcher preferences without starting a terminal or a provider."""
import os
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
from unittest.mock import patch

preferred = runpy.run_path(str(Path(__file__).resolve().parents[1] / "deploy/apps/orbit-assist"))["preferred_agent"]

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
