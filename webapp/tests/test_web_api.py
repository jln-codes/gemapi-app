"""Contrôles du fournisseur sans connexion à une instance externe."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import unittest
from unittest.mock import Mock, patch

import requests
from gemapi_webapp.ai import AiServiceError, MISTRAL_MODEL, chat_with_mistral
from gemapi_webapp.prompts import SYSTEM_PROMPT


FRONTEND_DIRECTORY = Path(__file__).resolve().parents[1] / "frontend"


class AiProviderTest(unittest.TestCase):
    def test_mistral_call_is_mocked_and_answer_is_normalized(self):
        response = Mock(status_code=200, ok=True)
        response.json.return_value = {
            "choices": [{"message": {"content": "  Bonjour depuis Mistral.  "}}]
        }

        with (
            patch.dict(os.environ, {"MISTRAL_API_KEY": "test-key"}),
            patch("gemapi_webapp.ai.requests.post", return_value=response) as post,
        ):
            messages = [
                {"role": "user", "content": "Bonjour"},
                {"role": "assistant", "content": "Bonjour !"},
                {"role": "user", "content": "Peux-tu préciser ?"},
            ]
            schema_context = "<schema>\nTABLE public.systemes\n</schema>"
            answer = chat_with_mistral(
                messages[:-1], schema_context, current_message=messages[-1]["content"]
            )

        self.assertEqual(answer.answer, "Bonjour depuis Mistral.")
        self.assertEqual(answer.executed_queries, ())

        request = post.call_args

        self.assertEqual(
            request.args[0],
            "https://api.mistral.ai/v1/chat/completions",
        )

        payload = request.kwargs["json"]

        self.assertEqual(payload["model"], MISTRAL_MODEL)
        self.assertEqual(len(payload["messages"]), len(messages) + 1)

        self.assertEqual(
            payload["messages"][0],
            {
                "role": "system",
                "content": f"{SYSTEM_PROMPT}\n\n{schema_context}",
            },
        )
        system_content = payload["messages"][0]["content"]
        self.assertTrue(system_content.startswith(SYSTEM_PROMPT))
        self.assertGreater(system_content.index(schema_context), 0)
        response_style = system_content.split("## Style de réponse", 1)[1]
        self.assertIn(
            "n’échappe pas les `|` séparant les colonnes",
            response_style,
        )
        self.assertIn(
            "place l’en-tête, la ligne de séparation et chaque ligne de données "
            "sur des lignes distinctes",
            response_style,
        )
        self.assertIn("assistant de consultation de GEMAPI", system_content)
        self.assertIn("schéma GEMAPI configuré", system_content)
        self.assertIn(
            "données réellement obtenues depuis PostgreSQL/PostGIS",
            system_content,
        )
        self.assertIn("contexte de schéma fourni", system_content)
        for obsolete in ("SIRS", "CouchDB", "migration"):
            self.assertNotIn(obsolete, SYSTEM_PROMPT)

        self.assertEqual(
            payload["messages"][1:],
            messages,
        )

        self.assertEqual(
            request.kwargs["headers"]["Authorization"],
            "Bearer test-key",
        )

    def test_mistral_answer_preserves_markdown_table_newlines(self):
        table = "\n".join([
            "| **Outil** | **Rôle** | **Public cible** | **Statut** |",
            "|---|---|---|---|",
            "| **QGIS** | Outil de contrôle. | Experts SIG. | Complémentaire. |",
            "| **Application web** | Interface métier. | Gestionnaires. | Interface cible. |",
        ])
        response = Mock(status_code=200, ok=True)
        response.json.return_value = {
            "choices": [{"message": {"content": f"\n{table}\n"}}]
        }

        with (
            patch.dict(os.environ, {"MISTRAL_API_KEY": "test-key"}),
            patch("gemapi_webapp.ai.requests.post", return_value=response),
        ):
            answer = chat_with_mistral([], "schema", current_message="Fais un tableau")

        self.assertEqual(answer.answer, table)
        self.assertIn("|\n|---|", answer.answer)
        self.assertNotIn("| |---|", answer.answer)

    def test_mistral_provider_errors_are_transformed_without_response_body(self):
        cases = (
            (401, "L’authentification de l’assistant IA a échoué."),
            (429, "limite de requêtes"),
            (503, "temporairement indisponible"),
        )
        for status_code, expected in cases:
            with self.subTest(status_code=status_code):
                response = Mock(status_code=status_code, ok=False)
                response.text = "provider-secret-detail"
                with (
                    patch.dict(os.environ, {"MISTRAL_API_KEY": "test-key"}),
                    patch("gemapi_webapp.ai.requests.post", return_value=response),
                    self.assertRaises(AiServiceError) as raised,
                ):
                    chat_with_mistral([], "schema", current_message="Bonjour")
                self.assertIn(expected, str(raised.exception))
                self.assertNotIn(response.text, str(raised.exception))

    def test_mistral_timeout_and_invalid_response_are_transformed(self):
        with (
            patch.dict(os.environ, {"MISTRAL_API_KEY": "test-key"}),
            patch(
                "gemapi_webapp.ai.requests.post",
                side_effect=requests.Timeout(),
            ),
            self.assertRaises(AiServiceError) as timeout,
        ):
            chat_with_mistral([], "schema", current_message="Bonjour")
        self.assertEqual(timeout.exception.status_code, 504)

        with (
            patch.dict(os.environ, {"MISTRAL_API_KEY": "test-key"}),
            patch(
                "gemapi_webapp.ai.requests.post",
                side_effect=requests.ConnectionError(),
            ),
            self.assertRaisesRegex(AiServiceError, "temporairement indisponible"),
        ):
            chat_with_mistral([], "schema", current_message="Bonjour")

        response = Mock(status_code=200, ok=True)
        response.json.return_value = {"choices": []}
        with (
            patch.dict(os.environ, {"MISTRAL_API_KEY": "test-key"}),
            patch("gemapi_webapp.ai.requests.post", return_value=response),
            self.assertRaisesRegex(AiServiceError, "réponse.*invalide"),
        ):
            chat_with_mistral([], "schema", current_message="Bonjour")


class AiRenderingTest(unittest.TestCase):
    def test_frontend_ai_chat_posts_text_and_renders_with_text_content(self):
        page = (FRONTEND_DIRECTORY / "map.html").read_text(encoding="utf-8")
        script = (FRONTEND_DIRECTORY / "js" / "ai-panel.js").read_text(encoding="utf-8")
        self.assertIn('fetchJson("/api/ai/chat"', script)
        self.assertIn("const aiConversationHistory = []", script)
        self.assertIn("aiConversationHistory.push({ role, content })", script)
        self.assertIn("conversation_summary: aiMemory.conversation_summary", script)
        self.assertIn("recent_messages: aiMemory.recent_messages", script)
        self.assertIn("message,", script)
        self.assertIn("sessionStorage", script)
        self.assertIn("{ error: true, remember: false }", script)
        self.assertIn("aiMessageInput.disabled = pending", script)
        self.assertIn("aiSendButton.disabled = pending", script)
        self.assertIn('event.key === "Enter"', script)
        self.assertIn('src="/static/vendor/marked/marked.umd.js"', page)
        self.assertIn("function renderAiMarkdown(content)", script)
        self.assertIn('role === "assistant"', script)
        self.assertIn('role === "user"', script)
        self.assertIn("body.textContent = content", script)
        self.assertIn("consultedSources: response.consulted_sources", script)
        self.assertNotIn("body.innerHTML", script)
        self.assertNotIn("MISTRAL_API_KEY", page)
        self.assertNotIn("MISTRAL_API_KEY", script)
        self.assertNotIn("localStorage", script)
        self.assertNotIn("indexedDB", script)

    def test_frontend_renders_assistant_markdown_with_safe_dom(self):
        script = (FRONTEND_DIRECTORY / "js" / "ai-panel.js").read_text(encoding="utf-8")
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible pour le test Markdown IA.")

        render_source = "async function copyTextToClipboard" + script.split(
            "async function copyTextToClipboard", 1
        )[1].split("function setAiRequestPending", 1)[0]
        program = render_source + r'''
class TextNode {
  constructor(value) {
    this.nodeType = 3;
    this.value = String(value);
  }
  get textContent() { return this.value; }
  set textContent(value) { this.value = String(value); }
}
class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.listeners = {};
    this.attributes = {};
    this.dataset = {};
    this.className = "";
    this.classList = { add: (...names) => { this.className += ` ${names.join(" ")}`; } };
    this._text = "";
    this.open = false;
    this.scrollHeight = 10;
  }
  append(...children) { this.children.push(...children); }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  remove() { this.removed = true; }
  select() { this.selected = true; }
  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join("");
  }
  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }
}
function findAll(root, tagName) {
  const matches = [];
  (root.children || []).forEach((child) => {
    if (child.tagName === tagName) matches.push(child);
    matches.push(...findAll(child, tagName));
  });
  return matches;
}
const document = {
  body: new Element("body"),
  createElement(tagName) { return new Element(tagName); },
  createTextNode(value) { return new TextNode(value); },
  execCommand(command) { return command === "copy"; },
};
globalThis.marked = require("./webapp/frontend/vendor/marked/marked.umd.js");
let copiedText = null;
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { clipboard: { async writeText(text) { copiedText = text; } } },
});
const window = { setTimeout(callback) { callback(); } };
const aiConversation = new Element("conversation");
const aiConversationEmpty = { remove() {} };
const aiConversationHistory = [];

(async () => {
  const markdown = [
    "**SIRS**",
    "",
    "### Mon rôle",
    "",
    "- point 1",
    "- point 2",
    "",
    "La table `troncons` et *son contenu*.",
    "",
    "```sql",
    "SELECT '<tag>';",
    "```",
    "",
    "> citation",
    "",
    "[Documentation](https://example.test/guide)",
  ].join("\n");
  const body = renderAiMarkdown(markdown);
  const codeBlocks = findAll(body, "pre");
  const code = findAll(codeBlocks[0], "code")[0];
  const copyButton = findAll(body, "button")[0];
  await copyButton.listeners.click();

  const unsafe = renderAiMarkdown([
    "<script>alert(1)</script>",
    "",
    "<img src=x onerror=alert(1)>",
    "",
    "[test](javascript:alert(1))",
  ].join("\n"));

  appendAiMessage("user", "**pas de Markdown** <img src=x onerror=alert(1)>");
  const userBody = aiConversation.children[0].children[1];
  const safeLink = findAll(body, "a")[0];
  process.stdout.write(JSON.stringify({
    strong: findAll(body, "strong").map((item) => item.textContent),
    headings: findAll(body, "h3").map((item) => item.textContent),
    listItems: findAll(body, "li").map((item) => item.textContent),
    inlineCode: findAll(body, "code").map((item) => item.textContent),
    paragraphs: findAll(body, "p").map((item) => item.textContent),
    quoteCount: findAll(body, "blockquote").length,
    codeBlockCount: codeBlocks.length,
    codeText: code.textContent,
    codeLanguage: code.dataset.language,
    copiedText,
    copyButtonText: copyButton.textContent,
    safeLink: { href: safeLink.href, target: safeLink.target, rel: safeLink.rel },
    unsafeTags: findAll(unsafe, "script").length + findAll(unsafe, "img").length,
    unsafeLinks: findAll(unsafe, "a").length,
    unsafeText: unsafe.textContent,
    userTag: userBody.tagName,
    userText: userBody.textContent,
    userMarkupTags: findAll(userBody, "strong").length + findAll(userBody, "img").length,
  }));
})();
'''
        result = json.loads(subprocess.check_output([node, "-e", program], text=True))
        self.assertEqual(result["strong"], ["SIRS"])
        self.assertEqual(result["headings"], ["Mon rôle"])
        self.assertEqual(result["listItems"], ["point 1", "point 2"])
        self.assertIn("troncons", result["inlineCode"])
        self.assertEqual(result["codeBlockCount"], 1)
        self.assertEqual(result["codeText"], "SELECT '<tag>';" )
        self.assertEqual(result["codeLanguage"], "sql")
        self.assertEqual(result["copiedText"], result["codeText"])
        self.assertEqual(result["copyButtonText"], "Copier")
        self.assertEqual(result["quoteCount"], 1)
        self.assertEqual(result["safeLink"], {
            "href": "https://example.test/guide",
            "target": "_blank",
            "rel": "noopener noreferrer",
        })
        self.assertEqual(result["unsafeTags"], 0)
        self.assertEqual(result["unsafeLinks"], 0)
        self.assertIn("<script>alert(1)</script>", result["unsafeText"])
        self.assertIn("<img src=x onerror=alert(1)>", result["unsafeText"])
        self.assertEqual(result["userTag"], "span")
        self.assertEqual(
            result["userText"],
            "**pas de Markdown** <img src=x onerror=alert(1)>",
        )
        self.assertEqual(result["userMarkupTags"], 0)
        self.assertNotIn("innerHTML", render_source)
        self.assertNotIn("Exécuter", render_source)

    def test_frontend_renders_markdown_tables_without_altering_code_pipes(self):
        script = (FRONTEND_DIRECTORY / "js" / "ai-panel.js").read_text(encoding="utf-8")
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible pour le test Markdown IA.")

        render_source = "async function copyTextToClipboard" + script.split(
            "async function copyTextToClipboard", 1
        )[1].split("function setAiRequestPending", 1)[0]
        program = render_source + r'''
class TextNode {
  constructor(value) { this.nodeType = 3; this.value = String(value); }
  get textContent() { return this.value; }
  set textContent(value) { this.value = String(value); }
}
class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.listeners = {};
    this.attributes = {};
    this.dataset = {};
    this.className = "";
    this._text = "";
  }
  append(...children) { this.children.push(...children); }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join("");
  }
  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }
}
function findAll(root, tagName) {
  const matches = [];
  (root.children || []).forEach((child) => {
    if (child.tagName === tagName) matches.push(child);
    matches.push(...findAll(child, tagName));
  });
  return matches;
}
const document = {
  createElement(tagName) { return new Element(tagName); },
  createTextNode(value) { return new TextNode(value); },
  execCommand() { return true; },
};
const window = { setTimeout(callback) { callback(); } };
const markedLibrary = require("./webapp/frontend/vendor/marked/marked.umd.js");
let markdownInputsPassedToMarked = [];
globalThis.marked = {
  lexer(content, options) {
    markdownInputsPassedToMarked.push(String(content));
    return markedLibrary.lexer(content, options);
  },
};

const standardTable = [
  "| Action | Autorisée ? | Responsable |",
  "|--------|-------------|-------------|",
  "| Lire | **Oui** | `SIRS` |",
  "| Réparer | Non | Gestionnaire |",
].join("\n");
const escapedTable = [
  "\\| Action \\| Autorisée ? \\| Responsable \\|",
  "\\|--------\\|-------------\\|-------------\\|",
  "\\| Lire \\| **Oui** \\| `SIRS` \\|",
  "\\| Réparer \\| Non \\| Gestionnaire \\|",
].join("\n");
const codeWithPipes = [
  "```sql",
  "SELECT 'a \\| b | c';",
  "```",
].join("\n");
const hostile = [
  "| Colonne | Valeur |",
  "|---------|--------|",
  "| XSS | <img src=x onerror=alert(1)> |",
  "| Lien | [test](javascript:alert(1)) |",
].join("\n");
const exactMistralRegressionTable = [
  "| **Outil** | **Rôle** | **Public cible** | **Statut** |",
  "|---|---|---|---|",
  "| **QGIS** | Outil de contrôle. | Experts SIG. | Complémentaire. |",
  "| **Application web** | Interface métier. | Gestionnaires. | Interface cible. |",
].join("\n");
const flattenedMistralTable = "| **Outil** | **Rôle** | **Public cible** | **Statut** | |---|---|---|---| | **QGIS** | Outil de contrôle. | Experts SIG. | Complémentaire. | | **Application web** | Interface métier. | Gestionnaires. | Interface cible. |";

const standardTokens = markedLibrary.lexer(standardTable, { gfm: true, breaks: false });
const escapedTokens = markedLibrary.lexer(escapedTable, { gfm: true, breaks: false });
const normalizedEscapedTokens = markedLibrary.lexer(
  normalizeEscapedMarkdownTables(escapedTable),
  { gfm: true, breaks: false },
);
const flattenedTokens = markedLibrary.lexer(
  flattenedMistralTable,
  { gfm: true, breaks: false },
);

const standardBody = renderAiMarkdown(standardTable);
const escapedBody = renderAiMarkdown(escapedTable);
const codeBody = renderAiMarkdown(codeWithPipes);
const hostileBody = renderAiMarkdown(hostile);
markdownInputsPassedToMarked = [];
const exactBody = renderAiMarkdown(exactMistralRegressionTable);

process.stdout.write(JSON.stringify({
  tokenTypes: {
    standard: standardTokens.map((token) => token.type),
    escaped: escapedTokens.map((token) => token.type),
    normalizedEscaped: normalizedEscapedTokens.map((token) => token.type),
    flattened: flattenedTokens.map((token) => token.type),
  },
  standard: {
    tableCount: findAll(standardBody, "table").length,
    headers: findAll(standardBody, "th").map((cell) => cell.textContent),
    cells: findAll(standardBody, "td").map((cell) => cell.textContent),
    strong: findAll(standardBody, "strong").map((item) => item.textContent),
    code: findAll(standardBody, "code").map((item) => item.textContent),
    rawText: standardBody.textContent,
  },
  escaped: {
    tableCount: findAll(escapedBody, "table").length,
    headers: findAll(escapedBody, "th").map((cell) => cell.textContent),
    cells: findAll(escapedBody, "td").map((cell) => cell.textContent),
    rawText: escapedBody.textContent,
  },
  code: {
    blocks: findAll(codeBody, "pre").length,
    text: findAll(codeBody, "code")[0].textContent,
  },
  hostile: {
    images: findAll(hostileBody, "img").length,
    links: findAll(hostileBody, "a").length,
    text: hostileBody.textContent,
  },
  exactRegression: {
    tableCount: findAll(exactBody, "table").length,
    headers: findAll(exactBody, "th").map((cell) => cell.textContent),
    cells: findAll(exactBody, "td").map((cell) => cell.textContent),
    markedInput: markdownInputsPassedToMarked[0],
  },
}));
'''
        result = json.loads(subprocess.check_output([node, "-e", program], text=True))
        self.assertEqual(result["tokenTypes"]["standard"], ["table"])
        self.assertEqual(result["tokenTypes"]["escaped"], ["paragraph"])
        self.assertEqual(result["tokenTypes"]["normalizedEscaped"], ["table"])
        self.assertEqual(result["tokenTypes"]["flattened"], ["paragraph"])
        self.assertEqual(result["standard"]["tableCount"], 1)
        self.assertEqual(
            result["standard"]["headers"],
            ["Action", "Autorisée ?", "Responsable"],
        )
        self.assertIn("Lire", result["standard"]["cells"])
        self.assertIn("Réparer", result["standard"]["cells"])
        self.assertEqual(result["standard"]["strong"], ["Oui"])
        self.assertIn("SIRS", result["standard"]["code"])
        self.assertNotIn("|--------|", result["standard"]["rawText"])
        self.assertEqual(result["escaped"]["tableCount"], 1)
        self.assertEqual(
            result["escaped"]["headers"],
            ["Action", "Autorisée ?", "Responsable"],
        )
        self.assertIn("Réparer", result["escaped"]["cells"])
        self.assertNotIn("\\|", result["escaped"]["rawText"])
        self.assertEqual(result["code"]["blocks"], 1)
        self.assertEqual(result["code"]["text"], "SELECT 'a \\| b | c';")
        self.assertEqual(result["hostile"]["images"], 0)
        self.assertEqual(result["hostile"]["links"], 0)
        self.assertIn("<img src=x onerror=alert(1)>", result["hostile"]["text"])
        self.assertEqual(result["exactRegression"]["tableCount"], 1)
        self.assertEqual(
            result["exactRegression"]["headers"],
            ["Outil", "Rôle", "Public cible", "Statut"],
        )
        self.assertIn("Application web", result["exactRegression"]["cells"])
        self.assertIn("|\n|---|", result["exactRegression"]["markedInput"])
        self.assertNotIn("| |---|", result["exactRegression"]["markedInput"])

    def test_frontend_renders_safe_collapsible_sql_with_copy_only(self):
        script = (FRONTEND_DIRECTORY / "js" / "ai-panel.js").read_text(encoding="utf-8")
        css = (FRONTEND_DIRECTORY / "css" / "app.css").read_text(encoding="utf-8")
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible pour le test de rendu IA.")

        render_source = "async function copyTextToClipboard" + script.split(
            "async function copyTextToClipboard", 1
        )[1].split("function setAiRequestPending", 1)[0]
        program = render_source + r'''
class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.listeners = {};
    this.classList = { add: (...names) => { this.classes = names; } };
    this.textContent = "";
    this.open = false;
    this.scrollHeight = 10;
  }
  append(...children) { this.children.push(...children); }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  setAttribute(name, value) { this[name] = value; }
  remove() { this.removed = true; }
  select() { this.selected = true; }
}
const document = {
  body: new Element("body"),
  createElement(tagName) { return new Element(tagName); },
  execCommand(command) { return command === "copy"; },
};
let copiedText = null;
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { clipboard: { async writeText(text) { copiedText = text; } } },
});
const window = { setTimeout(callback) { callback(); } };
const aiConversation = new Element("conversation");
const aiConversationEmpty = { remove() {} };
const aiConversationHistory = [];

(async () => {
  appendAiMessage("assistant", "Sans SQL");
  const noSqlChildren = aiConversation.children[0].children.length;
  const unsafeSql = "SELECT '<script>alert(1)</script>'";
  appendAiMessage("assistant", "Avec SQL", {
    executedQueries: [{ sql: unsafeSql }],
  });
  appendAiMessage("assistant", "Deux SQL", {
    executedQueries: [{ sql: "SELECT 1" }, { sql: "SELECT 1" }],
  });
  const details = aiConversation.children[1].children[2];
  const query = details.children[1];
  const code = query.children[1].children[0];
  const button = query.children[2];
  await button.listeners.click();
  const multiple = aiConversation.children[2].children[2];
  process.stdout.write(JSON.stringify({
    noSqlChildren,
    detailsTag: details.tagName,
    detailsOpen: details.open,
    summary: details.children[0].textContent,
    code: code.textContent,
    copiedText,
    buttonText: button.textContent,
    multipleQueries: multiple.children.length - 1,
    history: aiConversationHistory,
  }));
})();
'''
        result = json.loads(subprocess.check_output([node, "-e", program], text=True))
        self.assertEqual(result["noSqlChildren"], 2)
        self.assertEqual(result["detailsTag"], "details")
        self.assertFalse(result["detailsOpen"])
        self.assertIn("SQL", result["summary"])
        self.assertIn("1", result["summary"])
        self.assertEqual(result["code"], "SELECT '<script>alert(1)</script>'")
        self.assertEqual(result["copiedText"], result["code"])
        self.assertEqual(result["buttonText"], "Copier")
        self.assertEqual(result["multipleQueries"], 2)
        self.assertEqual(len(result["history"]), 3)
        self.assertTrue(all(set(item) == {"role", "content"} for item in result["history"]))
        self.assertIn('document.createElement("details")', render_source)
        self.assertIn("code.textContent = query.sql", render_source)
        self.assertNotIn("innerHTML", render_source)
        self.assertIn('document.execCommand("copy")', render_source)
        self.assertIn('copyButton.textContent = "Copié"', render_source)
        self.assertNotIn("Exécuter", render_source)
        self.assertNotIn("Ouvrir dans Requêtes", render_source)
        self.assertIn(".ai-sql-details summary", css)

    def test_frontend_renders_safe_document_sources_separately_from_history(self):
        script = (FRONTEND_DIRECTORY / "js" / "ai-panel.js").read_text(encoding="utf-8")
        css = (FRONTEND_DIRECTORY / "css" / "app.css").read_text(encoding="utf-8")
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible pour le test des sources IA.")

        render_source = "async function copyTextToClipboard" + script.split(
            "async function copyTextToClipboard", 1
        )[1].split("function setAiRequestPending", 1)[0]
        program = render_source + r'''
class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.listeners = {};
    this.className = "";
    this.classList = { add: (...names) => { this.className += names.join(" "); } };
    this._text = "";
    this.scrollHeight = 10;
  }
  append(...children) { this.children.push(...children); }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  setAttribute(name, value) { this[name] = value; }
  remove() {}
  get textContent() { return this._text + this.children.map((item) => item.textContent).join(""); }
  set textContent(value) { this._text = String(value); this.children = []; }
}
const document = {
  body: new Element("body"),
  createElement(tagName) { return new Element(tagName); },
  execCommand() { return true; },
};
const navigator = {};
const window = { setTimeout(callback) { callback(); } };
const aiConversation = new Element("conversation");
const aiConversationEmpty = { remove() {} };
const aiConversationHistory = [];

appendAiMessage("assistant", "Sans source");
appendAiMessage("assistant", "Avec source", {
  consultedSources: [{
    title: "<img src=x onerror=alert(1)>",
    path: "docs/<script>.md",
    heading: "Architecture <b>serveur</b>",
  }],
});
appendAiMessage("assistant", "Avec SQL et sources", {
  executedQueries: [{ sql: "SELECT 1" }],
  consultedSources: [
    { title: "README", path: "README.md", heading: null },
    { title: "Guide", path: "docs/guide.md", heading: "Procédure" },
  ],
  externalSources: [
    {
      title: "<img src=x onerror=alert(1)>",
      organization: "Cerema <script>alert(1)</script>",
      url: "https://www.cerema.fr/fr/guide",
    },
    {
      title: "Lien dangereux",
      organization: "Source hostile",
      url: "javascript:alert(1)",
    },
  ],
});
const none = aiConversation.children[0];
const one = aiConversation.children[1].children[2];
const both = aiConversation.children[2];
process.stdout.write(JSON.stringify({
  noSourceChildren: none.children.length,
  oneTag: one.tagName,
  oneSummary: one.children[0].textContent,
  unsafeText: one.children[1].textContent,
  unsafeChildTags: one.children[1].children.map((item) => item.tagName),
  sqlClass: both.children[2].className,
  sourceClass: both.children[3].className,
  sourceSummary: both.children[3].children[0].textContent,
  sourceCount: both.children[3].children.length - 1,
  headinglessChildren: both.children[3].children[1].children.length,
  externalClass: both.children[4].className,
  externalSummary: both.children[4].children[0].textContent,
  externalCount: both.children[4].children.length - 1,
  externalTitle: both.children[4].children[1].children[0].textContent,
  externalOrganization: both.children[4].children[1].children[1].textContent,
  externalHref: both.children[4].children[1].children[0].href,
  externalTarget: both.children[4].children[1].children[0].target,
  externalRel: both.children[4].children[1].children[0].rel,
  history: aiConversationHistory,
}));
'''
        result = json.loads(subprocess.check_output([node, "-e", program], text=True))
        self.assertEqual(result["noSourceChildren"], 2)
        self.assertEqual(result["oneTag"], "details")
        self.assertEqual(result["oneSummary"], "Sources consultées — 1")
        self.assertIn("<img src=x onerror=alert(1)>", result["unsafeText"])
        self.assertEqual(result["unsafeChildTags"], ["strong", "code", "span"])
        self.assertEqual(result["sqlClass"], "ai-sql-details")
        self.assertEqual(result["sourceClass"], "ai-source-details")
        self.assertEqual(result["sourceSummary"], "Sources consultées — 2")
        self.assertEqual(result["sourceCount"], 2)
        self.assertEqual(result["headinglessChildren"], 2)
        self.assertEqual(result["externalClass"], "ai-external-source-details")
        self.assertEqual(result["externalSummary"], "Sources externes consultées — 1")
        self.assertEqual(result["externalCount"], 1)
        self.assertEqual(result["externalTitle"], "<img src=x onerror=alert(1)>")
        self.assertIn("<script>alert(1)</script>", result["externalOrganization"])
        self.assertEqual(result["externalHref"], "https://www.cerema.fr/fr/guide")
        self.assertEqual(result["externalTarget"], "_blank")
        self.assertEqual(result["externalRel"], "noopener noreferrer")
        self.assertEqual(len(result["history"]), 3)
        self.assertTrue(all(set(item) == {"role", "content"} for item in result["history"]))
        self.assertIn(".ai-source-details summary", css)
        self.assertIn(".ai-external-source-details summary", css)
        self.assertIn("title.textContent = source.title", render_source)
        self.assertIn("path.textContent = source.path", render_source)
        self.assertIn("link.textContent = source.title", render_source)
        self.assertIn('link.rel = "noopener noreferrer"', render_source)
        self.assertNotIn("innerHTML", render_source)
