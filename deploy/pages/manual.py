"""Build the OrbitOS manual at any Pages project prefix using only the standard library."""

from html import escape
from html.parser import HTMLParser
from pathlib import Path
import shutil
from urllib.parse import unquote, urljoin, urlsplit


SOURCE = Path(__file__).resolve().parent / "docs"
REPO = "https://github.com/andeplane/orbitos"
GROUPS = {
    "Introduction": {"": "Overview", "start": "Get started"},
    "Run OrbitOS": {
        "run": "Run it yourself",
        "browser": "Browser",
        "docker": "Docker",
        "vmware": "VMware",
    },
    "Workspace": {"agents": "Agents and CLI", "objects": "Objects and tasks"},
}
PAGES = {key: title for group in GROUPS.values() for key, title in group.items()}
ICONS = {
    "": "M3 4h6q3 0 3 3 0-3 3-3h6v15h-6q-3 0-3 2 0-2-3-2H3zM12 7v14",
    "start": "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16 8l-2.5 5.5L8 16l2.5-5.5z",
    "run": "M4 4h16v12H4zM12 16v4m-4 0h8M10 7v6l5-3z",
    "browser": "M3 4h18v16H3zM3 9h18M6 6.5h.2m3 0h.2",
    "docker": "M3 11h8v8H3zM13 11h8v8h-8zM8 11V4h8v7",
    "vmware": "M3 4h12v12H3zM15 9h6v12H9v-5",
    "agents": "M4 5l7 7-7 7m9 0h7",
    "objects": "M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5",
    "menu": "M3 5h18M3 12h18M3 19h18",
    "out": "M5 19 19 5M6 5h13v13",
    "back": "M20 12H4m6-6-6 6 6 6",
    "next": "M4 12h16m-6-6 6 6-6 6",
}


def icon(name):
    return (f'<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" '
            f'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" '
            f'stroke-linejoin="round"><path d="{ICONS[name]}"/></svg>')


class Article(HTMLParser):
    """Read the outline and link targets without modifying authored HTML or code samples."""

    def __init__(self, slug):
        super().__init__()
        self.file = SOURCE / f"{slug or 'index'}.html"
        self.html = self.file.read_text(encoding="utf-8").strip()
        self.ids = {"content"}
        self.links = []
        self.sections = []
        self.title = None
        self.heading = None
        self.feed(self.html)
        self.close()
        if not self.title or not self.sections:
            raise ValueError(f"{self.file} needs an h1 and at least one h2 with an id")

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        anchor = attributes.get("id")
        if "id" in attributes:
            if not anchor or anchor in self.ids:
                raise ValueError(f"{self.file} has a missing or duplicate id {anchor!r}")
            self.ids.add(anchor)
        if tag == "a" and "href" in attributes:
            self.links.append(attributes["href"])
        if tag in ("h1", "h2"):
            self.heading = (tag, anchor, [])

    def handle_data(self, data):
        if self.heading:
            self.heading[2].append(data)

    def handle_endtag(self, tag):
        if self.heading and self.heading[0] == tag:
            _, anchor, text = self.heading
            label = escape(" ".join("".join(text).split()))
            if not label or (tag == "h2" and not anchor):
                raise ValueError(f"{self.file} needs a heading label and an id for each h2")
            if tag == "h1":
                if self.title:
                    raise ValueError(f"{self.file} has multiple h1 headings")
                self.title = label
            else:
                self.sections.append((escape(anchor), label))
            self.heading = None


def validate_links(articles):
    # Resolve as a project deployment so an accidental site-root link fails locally.
    targets = {"/orbitos/docs/" + (slug + "/" if slug else ""): page
               for slug, page in articles.items()}
    for path, page in targets.items():
        for href in page.links:
            target = urlsplit(urljoin(path, href))
            if target.scheme or target.netloc or target.path in ("/orbitos/", "/orbitos/notices.html"):
                continue
            name = unquote(target.path).removesuffix("index.html")
            if name not in targets or (target.fragment and unquote(target.fragment) not in targets[name].ids):
                raise ValueError(f"Broken link in {page.file}: {href}")


def render(slug, page):
    home = "../" if slug else "./"
    root = "../../" if slug else "../"
    nav = []
    for group, entries in GROUPS.items():
        nav.append(f'<p class="label">{group}</p>')
        for key, label in entries.items():
            current = ' aria-current="page"' if key == slug else ""
            link = home + (key + "/" if key else "")
            nav.append(f'<a href="{link}"{current}>{icon(key)}{label}</a>')
    links = "\n".join(nav)
    outline = "\n".join(f'<a href="#{anchor}">{text}</a>' for anchor, text in page.sections)
    keys = list(PAGES)
    pager = []
    for delta, direction, arrow in [(-1, "Previous", "back"), (1, "Next", "next")]:
        index = keys.index(slug) + delta
        if 0 <= index < len(keys):
            key = keys[index]
            link = home + (key + "/" if key else "")
            pager.append(f'<a class="{arrow}" href="{link}"><span>{direction}</span>'
                         f'<strong>{icon(arrow)}{PAGES[key]}</strong></a>')
    category = next(group for group, entries in GROUPS.items() if slug in entries)
    crumb = (f'<div class="crumb"><a href="{home}">Docs</a><span>/</span>{category}</div>'
             if slug else "")
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>{page.title}{" · OrbitOS Docs" if slug else ""}</title>
  <link rel="icon" href="{root}mark.svg">
  <link rel="stylesheet" href="{home}manual.css">
  <script src="{home}manual.js" defer></script>
</head>
<body>
  <a class="skip" href="#content">Skip to content</a>
  <header>
    <div class="wrap bar">
      <details class="menu">
        <summary aria-label="Guide menu">{icon("menu")}</summary>
        <nav class="guide" aria-label="Mobile documentation">
          {links}
          <a class="mobile-repo" href="{REPO}">{icon("out")}GitHub</a>
        </nav>
      </details>
      <a href="{home}" class="brand"><img src="{root}mark.svg" alt="" width="31" height="31">OrbitOS <span>Docs</span></a>
      <a class="repository" href="{REPO}">GitHub {icon("out")}</a>
      <a class="button launch" href="{root}" target="_blank" rel="noopener">Open OrbitOS {icon("out")}</a>
    </div>
  </header>
  <div class="wrap layout">
    <nav class="guide sidebar" aria-label="Documentation">{links}</nav>
    <main id="content" tabindex="-1">
      {crumb}
      <article>
{page.html}
      </article>
      <nav class="pager" aria-label="Previous and next guides">{"".join(pager)}</nav>
      <footer><a href="{REPO}/blob/main/deploy/pages/docs/{page.file.name}">View source {icon("out")}</a>
        <a href="#content">Back to top ↑</a></footer>
    </main>
    <nav class="outline" aria-label="On this page">
      <p class="label">On this page</p>
      {outline}
    </nav>
  </div>
</body>
</html>
"""


def build_docs(site):
    articles = {slug: Article(slug) for slug in PAGES}
    validate_links(articles)
    destination = site / "docs"
    destination.mkdir(parents=True, exist_ok=True)
    for asset in ("manual.css", "manual.js"):
        shutil.copyfile(SOURCE / asset, destination / asset)
    for slug, article in articles.items():
        folder = destination / slug
        folder.mkdir(exist_ok=True)
        (folder / "index.html").write_text(render(slug, article), encoding="utf-8")
