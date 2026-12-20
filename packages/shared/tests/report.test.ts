import { describe, expect, test } from "bun:test";
import {
  REPORT_MAX_CHARS,
  REPORT_VOCABULARY,
  reportText,
  reportTitle,
  sanitizeReportHtml,
  splitRecap,
  splitTaskOutput,
} from "../src/index";

const ANSWER = [
  "```report",
  "<h1>Trois dépendances à mettre à jour</h1>",
  '<p class="r-lead">Rien d\'urgent.</p>',
  "```",
  "",
  "```recap",
  "- Trois dépendances plus récentes.",
  "- Rien de cassé.",
  "```",
  "",
  "Détail technique.",
].join("\n");

describe("The blocks of a finished task", () => {
  test("the report page and the recap are read apart from the rest", () => {
    expect(splitTaskOutput(ANSWER)).toEqual({
      report: '<h1>Trois dépendances à mettre à jour</h1>\n<p class="r-lead">Rien d\'urgent.</p>',
      recap: "- Trois dépendances plus récentes.\n- Rien de cassé.",
      headline: "Trois dépendances plus récentes.",
      details: "Détail technique.",
    });
  });

  test("the French name of the block is read, and only the first of each kind", () => {
    const { report, recap } = splitTaskOutput("```rapport\n<p>Un</p>\n```\n```recap\n- A\n```\n```recap\n- B\n```");
    expect(report).toBe("<p>Un</p>");
    expect(recap).toBe("- A");
  });

  test("a recap alone reads as before", () => {
    expect(splitTaskOutput("Avant\n```recap\n- Fait.\n```\nAprès")).toEqual({
      report: null,
      recap: "- Fait.",
      headline: "Fait.",
      details: "Avant\n\nAprès",
    });
    expect(splitRecap(ANSWER).headline).toBe("Trois dépendances plus récentes.");
    // An answer without a recap is returned as it is, report block included.
    expect(splitRecap("```report\n<p>Seul</p>\n```")).toEqual({
      recap: null,
      details: "```report\n<p>Seul</p>\n```",
      headline: null,
    });
  });

  test("a block left open is not read, and stays in the text", () => {
    expect(splitTaskOutput("```report\n<p>En cours").report).toBeNull();
    expect(splitTaskOutput("```report\n<p>En cours").details).toBe("```report\n<p>En cours");
    expect(splitTaskOutput("```report\n<h1>Fait</h1>\n```").recap).toBeNull();
    expect(splitTaskOutput("Texte simple")).toEqual({ report: null, recap: null, headline: null, details: "Texte simple" });
    // A block with nothing in it is not read either.
    expect(splitTaskOutput("```\n```recap\n- Fait.\n```").report).toBeNull();
  });

  test("a report left open does not swallow the recap that follows it", () => {
    expect(splitTaskOutput("```report\n<h1>Page</h1>\n```recap\n- Fait.\n```\n\nDétail.")).toEqual({
      report: "<h1>Page</h1>",
      recap: "- Fait.",
      headline: "Fait.",
      details: "Détail.",
    });
  });

  test("a fence opens a block on its own line only, and only a fence closes it", () => {
    const inline = splitTaskOutput("Texte ```report\n<p>Un</p>\n``` la suite");
    expect(inline.report).toBeNull();
    expect(inline.details).toBe("Texte ```report\n<p>Un</p>\n``` la suite");
    // Four backticks close four backticks.
    expect(splitTaskOutput("````report\n<p>Un</p>\n````").report).toBe("<p>Un</p>");
    // The lines of Windows end the same way.
    expect(splitTaskOutput("Avant\r\n```recap\r\n- Fait.\r\n```\r\nAprès")).toEqual({
      report: null,
      recap: "- Fait.",
      headline: "Fait.",
      details: "Avant\n\nAprès",
    });
  });
});

describe("The title and the words of a report page", () => {
  test("the title is the first h1, without its tags", () => {
    expect(reportTitle('<h1 class="x">Dépendances : <strong>3</strong> à jour &amp; rien</h1><h2>Autre</h2>')).toBe(
      "Dépendances : 3 à jour & rien"
    );
    expect(reportTitle("<h1></h1><p>Rien</p>")).toBeNull();
    expect(reportTitle("<h2>Un titre de section</h2>")).toBeNull();
    expect(reportTitle("Sans titre")).toBeNull();
  });

  test("the title is read quote by quote, and never where the page hides it", () => {
    // A `>` inside a quoted attribute does not end the heading.
    expect(reportTitle('<h1 title="a > b">Titre</h1>')).toBe("Titre");
    expect(reportTitle("<h1>Avant</h1><h1 title='x > y'>Après</h1>")).toBe("Avant");
    // A heading inside a script or written in an attribute is not the title of the page.
    expect(reportTitle("<script><h1>Piégé</h1></script><h1>Vrai</h1>")).toBe("Vrai");
    expect(reportTitle('<div title="<h1>Piégé</h1>"><h1>Vrai</h1>')).toBe("Vrai");
    expect(reportTitle("<textarea><h1>Piégé</h1></textarea><h1>Vrai</h1>")).toBe("Vrai");
    // A heading that says nothing gives way to the next one.
    expect(reportTitle("<h1> </h1><h1>Le bon</h1>")).toBe("Le bon");
    // Everything after `plaintext` is text: a heading written there is not one.
    expect(reportTitle("Avant<plaintext><h1>Piégé</h1>")).toBeNull();
  });

  test("a page of any shape is read in one pass, within its cap", () => {
    // Twenty thousand headings one inside the other took seconds to a pattern that walked back.
    const started = performance.now();
    expect(reportTitle(`${"<h1>".repeat(20_000)}Fin`)).toBe("Fin");
    // Beyond the cap the headings never close: the reading must not start again at each of them.
    expect(reportTitle("<h1>".repeat(30_000))).toBeNull();
    expect(reportTitle("<h1> </h1>".repeat(5_000) + "<h1>Fin</h1>")).toBe("Fin");
    expect(performance.now() - started).toBeLessThan(400);
    expect(reportTitle(`<h1>${"a".repeat(REPORT_MAX_CHARS)}</h1>`)).toHaveLength(140);
  });

  test("the words keep one block on each line, entities read", () => {
    expect(reportText("<h1>Titre</h1><p>Un <em>mot</em> &eacute;crit.</p><ul><li>A</li><li>B</li></ul>")).toBe(
      "Titre\nUn mot écrit.\nA\nB"
    );
    // A number is read like a name.
    expect(reportText("<p>Elle a re&#231;u 12&#xA0;&euro; et &amp; un &#x25CF;</p>")).toBe("Elle a reçu 12 € et & un ●");
    // The words of a page that was not rebuilt skip what it hides.
    expect(reportText("<p>Un</p><script>var a = 1;</script><p>Deux</p>")).toBe("Un\nDeux");
    // An emoji is not a word of the page: the character or the entity that writes it.
    expect(reportTitle("<h1>🚀 Livraison</h1>")).toBe("Livraison");
    expect(reportText("<p>Fait ✅ en 2 h &#128512;.</p><p>🚀</p><p>Suite &#x1F680; ici</p>")).toBe("Fait en 2 h .\nSuite ici");
  });
});

describe("The HTML of a report page, rebuilt from its allowlist", () => {
  const keep = (html: string) => sanitizeReportHtml(html);

  test("keeps the vocabulary of a report", () => {
    const html = [
      "<h1>Titre</h1>",
      '<p class="r-lead">Intro &amp; suite \u2014 fine.</p>',
      '<dl class="r-kpis"><div><dt>Mails</dt><dd class="is-warn">3</dd></div></dl>',
      '<ul class="r-todo"><li class="is-done">Fait</li><li class="is-todo">À faire</li></ul>',
      '<aside class="r-note is-bad"><h2>Attention</h2><p>Un point.</p></aside>',
      "<table><thead><tr><th colspan=\"2\">Paquet</th></tr></thead><tbody><tr><td rowspan=\"2\">a</td><td>b</td></tr></tbody></table>",
      "<details open><summary>Détail</summary><pre><code>a &lt; b</code></pre></details>",
      '<a href="https://example.com/doc?a=1&amp;b=2" title="Doc">Lien</a>',
    ].join("");
    expect(keep(html)).toBe(
      "<h1>Titre</h1>" +
        '<p class="r-lead">Intro &amp; suite - fine.</p>' +
        '<dl class="r-kpis"><div><dt>Mails</dt><dd class="is-warn">3</dd></div></dl>' +
        '<ul class="r-todo"><li class="is-done">Fait</li><li class="is-todo">À faire</li></ul>' +
        '<aside class="r-note is-bad"><h2>Attention</h2><p>Un point.</p></aside>' +
        '<table><thead><tr><th colspan="2">Paquet</th></tr></thead><tbody><tr><td rowspan="2">a</td><td>b</td></tr></tbody></table>' +
        '<details open=""><summary>Détail</summary><pre><code>a &lt; b</code></pre></details>' +
        '<a href="https://example.com/doc?a=1&amp;b=2" title="Doc">Lien</a>'
    );
  });

  test("draws every tag and every class the vocabulary names, and no other", () => {
    for (const tag of REPORT_VOCABULARY.tags) {
      const html = tag === "br" || tag === "hr" ? `<${tag}>a` : `<${tag}>a</${tag}>`;
      expect(keep(html)).toBe(html);
    }
    for (const name of [...REPORT_VOCABULARY.layouts, ...REPORT_VOCABULARY.states]) {
      expect(keep(`<p class="${name}">a</p>`)).toBe(`<p class="${name}">a</p>`);
    }
    expect(keep('<p class="hero">a</p>')).toBe("<p>a</p>");
  });

  test("drops every script, with what it carries", () => {
    expect(keep('<p>Avant</p><script>alert("x")</script><p>Après</p>')).toBe("<p>Avant</p><p>Après</p>");
    expect(keep('<p>Avant</p><SCRIPT src="https://evil.example/x.js">var a = "</p>";</SCRIPT><p>Après</p>')).toBe(
      "<p>Avant</p><p>Après</p>"
    );
    expect(keep("<style>p { color: red }</style><p>Texte</p>")).toBe("<p>Texte</p>");
    expect(keep('<svg><script>alert(1)</script><circle r="1"/></svg><p>Texte</p>')).toBe("<p>Texte</p>");
    expect(keep("<svg/><p>Texte</p>")).toBe("<p>Texte</p>");
    expect(keep("<math><mi>x</mi></math><p>Texte</p>")).toBe("<p>Texte</p>");
    expect(keep('<iframe src="https://evil.example"></iframe><p>Texte</p>')).toBe("<p>Texte</p>");
    expect(keep("<noscript><p>Piégé</p></noscript><p>Texte</p>")).toBe("<p>Texte</p>");
    expect(keep("<template><img src=x onerror=alert(1)></template><p>Texte</p>")).toBe("<p>Texte</p>");
    expect(keep("<textarea></textarea><img src=x onerror=alert(1)></textarea><p>Texte</p>")).toBe("<p>Texte</p>");
    // A script that never closes takes the rest with it.
    expect(keep("<p>Avant</p><script>alert(1)<p>Après</p>")).toBe("<p>Avant</p>");
  });

  test("drops what an element could carry", () => {
    expect(keep('<p onclick="alert(1)" style="color:red" data-x="1" class="r-lead evil x-y">Texte</p>')).toBe(
      '<p class="r-lead">Texte</p>'
    );
    expect(keep('<a href="javascript:alert(1)">Lien</a>')).toBe("<a>Lien</a>");
    expect(keep('<a href=" jAvAsCrIpT:alert(1)">Lien</a>')).toBe("<a>Lien</a>");
    expect(keep('<a href="&#106;avascript:alert(1)">Lien</a>')).toBe("<a>Lien</a>");
    expect(keep('<a href="data:text/html,x">Lien</a>')).toBe("<a>Lien</a>");
    expect(keep('<a href="https://ex\nample.com">Lien</a>')).toBe("<a>Lien</a>");
    expect(keep('<a href="https://example.com">Ok</a>')).toBe('<a href="https://example.com">Ok</a>');
    // A mail address goes nowhere from the console: it stays plain text, not a dead link.
    expect(keep('<a href="mailto:a@example.com">Ok</a>')).toBe("<a>Ok</a>");
    expect(keep('<img src=x onerror=alert(1)>Texte')).toBe("Texte");
    expect(keep('<form action="https://evil.example"><input name="a" value="x"><button>Go</button></form>')).toBe("Go");
    expect(keep('<meta http-equiv="refresh" content="0;url=https://evil.example"><p>Texte</p>')).toBe("<p>Texte</p>");
    expect(keep('<base href="https://evil.example/"><p>Texte</p>')).toBe("<p>Texte</p>");
    expect(keep('<link rel="stylesheet" href="https://evil.example/x.css"><p>Texte</p>')).toBe("<p>Texte</p>");
    expect(keep("<embed src=\"x\"><param name=\"x\" value=\"y\"><p>Texte</p>")).toBe("<p>Texte</p>");
  });

  test("drops comments and declarations, whatever their shape", () => {
    expect(keep("A<!-- hidden -->B")).toBe("AB");
    expect(keep("A<!-->B")).toBe("AB");
    expect(keep("A<!--->B")).toBe("AB");
    expect(keep("A<!-- x --!>B")).toBe("AB");
    expect(keep("A<!-- never closed")).toBe("A");
    expect(keep("A<!--[if IE]><script>alert(1)</script><![endif]-->B")).toBe("AB");
    expect(keep("<!doctype html><p>Texte</p>")).toBe("<p>Texte</p>");
    // A CDATA section in HTML is a comment up to the first `>`, as in a browser.
    expect(keep("<![CDATA[<img src=x onerror=alert(1)>]]><p>Texte</p>")).toBe("]]&gt;<p>Texte</p>");
  });

  test("reads a tag the way a browser does", () => {
    // A `>` inside a quoted value does not close the tag, and the value is escaped on the way out.
    expect(keep('<a title="a > b < c" href="https://example.com">Lien</a>')).toBe(
      '<a title="a &gt; b &lt; c" href="https://example.com">Lien</a>'
    );
    expect(keep('<p title="x><script>alert(1)</script>">Texte</p>')).toBe(
      '<p title="x&gt;&lt;script&gt;alert(1)&lt;/script&gt;">Texte</p>'
    );
    expect(keep('<p title="&quot; onmouseover=&quot;alert(1)">Texte</p>')).toBe(
      '<p title="&quot; onmouseover=&quot;alert(1)">Texte</p>'
    );
    expect(keep("<p/ >Texte</p>")).toBe("<p>Texte</p>");
    expect(keep("<p class = 'r-lead' >Texte</p>")).toBe('<p class="r-lead">Texte</p>');
    expect(keep('<p class=r-lead lang=fr>Texte</p>')).toBe('<p class="r-lead" lang="fr">Texte</p>');
    // An unquoted value runs to the `>`: the slash belongs to it, so the class is not a known one.
    expect(keep("<p class=r-lead/>Texte</p>")).toBe("<p>Texte</p>");
    expect(keep('<a href="https://example.com" href="javascript:alert(1)">Lien</a>')).toBe('<a href="https://example.com">Lien</a>');
    expect(keep('<a HREF="HTTPS://EXAMPLE.COM/A?B=1">Lien</a>')).toBe('<a href="HTTPS://EXAMPLE.COM/A?B=1">Lien</a>');
    expect(keep('<DIV CLASS="R-LEAD">Texte</DIV>')).toBe("<div>Texte</div>");
    expect(keep("<p class=\"r-lead\"onclick=\"alert(1)\">Texte</p>")).toBe('<p class="r-lead">Texte</p>');
  });

  test("closes what the agent left open and ignores what closes nothing", () => {
    expect(keep("<div><p>Texte")).toBe("<div><p>Texte</p></div>");
    expect(keep("<p>Un</p></p>Deux")).toBe("<p>Un</p>Deux");
    expect(keep("<b>Un<i>Deux</b>Trois</i>")).toBe("<b>Un<i>Deux</i></b>Trois");
    expect(keep("<br/><hr /><p>Texte</p>")).toBe("<br><hr><p>Texte</p>");
    expect(keep("<p>Texte</p")).toBe("<p>Texte</p>");
    // A tag the text ends inside is dropped whole, as by a browser.
    expect(keep('<p class="x')).toBe("");
  });

  test("a broken closing sequence is a character, not the end of the page", () => {
    expect(keep("<p>Avant</><p>Après</p>")).toBe("<p>Avant&lt;/&gt;<p>Après</p></p>");
    expect(keep("<p>Avant</ ><p>Après</p>")).toBe("<p>Avant&lt;/ &gt;<p>Après</p></p>");
    // A tag the text ends inside is not the end of a script: its real closing tag still counts.
    expect(keep("<p>Avant</p><script>var a = '<div class=\"x';</script><p>Après</p>")).toBe("<p>Avant</p><p>Après</p>");
  });

  test("escapes the text, keeps the entities, and writes an em dash as a hyphen", () => {
    expect(keep("<p>a < b et c > d &amp; e &fictif; &lt;script&gt;</p>")).toBe(
      "<p>a &lt; b et c &gt; d &amp; e &fictif; &lt;script&gt;</p>"
    );
    // An em dash, in any of its writings, becomes a plain hyphen.
    expect(keep("Coût\u2014élevé &mdash; vrai &#8212; ok")).toBe("Coût-élevé - vrai - ok");
    expect(keep("Texte <3")).toBe("Texte &lt;3");
    expect(keep("a\u0000b")).toBe("a\ufffdb");
    // Everything after `plaintext` is text.
    expect(keep("x<plaintext><b>rest</b>")).toBe("x&lt;b&gt;rest&lt;/b&gt;");
  });

  test("draws no emoji, the character or the number entity that writes one", () => {
    expect(keep("<h1>🚀 Livraison</h1><p>Fait ✅ en 2 h &#128512; et &#x1F680;.</p>")).toBe(
      "<h1> Livraison</h1><p>Fait en 2 h et .</p>"
    );
    // The signs are words: they stay, without their selector.
    expect(keep("<p>© 2026</p>")).toBe("<p>© 2026</p>");
    expect(keep("<p title=\"Avant 🚟\">Titre</p>")).toBe('<p title="Avant ">Titre</p>');
  });

  test("caps the spans, the attributes and the size", () => {
    expect(keep('<td colspan="9999">a</td><td colspan="0">b</td><td colspan="x">c</td><th rowspan="abc">d</th>')).toBe(
      '<td colspan="1000">a</td><td colspan="1">b</td><td>c</td><th>d</th>'
    );
    expect(keep('<ol start="-3"><li>a</li></ol><p start="1">b</p>')).toBe('<ol start="-3"><li>a</li></ol><p>b</p>');
    expect(keep('<time datetime="2026-12-05T09:30">9 h 30</time><time datetime="x\ny">a</time>')).toBe(
      '<time datetime="2026-12-05T09:30">9 h 30</time><time>a</time>'
    );
    expect(keep('<p dir="up" lang="!!" open>a</p><details open class="is-done"><summary>a</summary></details>')).toBe(
      '<p>a</p><details open="" class="is-done"><summary>a</summary></details>'
    );
    expect(keep(`<p>${"a".repeat(500)}</p>`)).toHaveLength(507);
    const big = keep(`<p>${"a".repeat(REPORT_MAX_CHARS + 50)}</p>`);
    expect(big).toHaveLength(REPORT_MAX_CHARS + 4);
  });
});
