export function HowItWorks() {
  return (
    <section className="section how-section" id="how">
      <div className="section-header how-header section-header-center anim">
        <div className="section-label section-label-center">
          <span className="how-label-zh">工作方式</span>
          <span className="how-label-en">How It Works</span>
        </div>
        <h2 className="section-title">
          <span className="how-title-zh">一条 scenario，一条可执行测试</span>
          <span className="how-title-en">One scenario, one runnable test</span>
        </h2>
        <p className="section-desc">
          <span className="how-desc-zh">
            生成器读取 OpenSpec change 里的 scenario，写出带 spec 锚的 Playwright
            用例；失败时 Healer 依据运行产物修复选择器——启用 test-runner MCP
            时在同一会话里完成——报告落在 openspec/reports/。
          </span>
          <span className="how-desc-en">
            The generator reads scenarios from the OpenSpec change and writes
            Playwright cases with spec anchors; on failure, the Healer repairs
            selectors from the run artifacts — in the same test-runner session
            when the MCP is enabled — and the run report lands under
            openspec/reports/.
          </span>
        </p>
      </div>

      <div className="transformation reveal">
        <div className="transform-pane transform-pane--spec">
          <div className="pane-bar">
            <span
              className="pane-file"
              title="openspec/changes/search/specs/search/spec.md"
            >
              openspec/changes/search/specs/search/spec.md
            </span>
          </div>
          <pre className="pane-code">
            <code>
              <span className="code-heading">### Requirement: Search</span>
              {"\n"}The search box SHALL filter the list{"\n"}by the entered
              keyword.{"\n\n"}
              <span className="code-heading">#### Scenario: Search finds matches</span>
              {"\n"}
              <span className="code-punct">-</span> <span className="code-key">WHEN</span>{" "}
              the user types a keyword{"\n"}
              <span className="code-punct">-</span> <span className="code-key">THEN</span>{" "}
              the list shows matching items
            </code>
          </pre>
        </div>

        <div className="transform-connector" aria-hidden="true" />

        <div className="transform-pane transform-pane--test">
          <div className="pane-bar">
            <span
              className="pane-file"
              title="tests/playwright/changes/search/search.spec.ts"
            >
              tests/playwright/changes/search/search.spec.ts
            </span>
          </div>
          <pre className="pane-code">
            <code>
              <span className="code-comment">// spec: search#Search</span>
              {"\n"}
              <span className="code-kw">test</span>(
              <span className="code-str">&apos;Search finds matches&apos;</span>,{" "}
              <span className="code-kw">async</span> ({"{ page }"}) =&gt; {"{"}
              {"\n  "}
              <span className="code-kw">const</span> app ={" "}
              <span className="code-kw">new</span> SearchPage(page);{"\n  "}
              <span className="code-kw">await</span> app.goto(
              <span className="code-str">&apos;/&apos;</span>);{"\n  "}
              <span className="code-kw">await</span> app.search(
              <span className="code-str">&apos;playwright&apos;</span>);{"\n  "}
              <span className="code-kw">await</span> expect(app.results.first())
              {"\n    "}.toContainText(
              <span className="code-str">&apos;playwright&apos;</span>);{"\n"}
              {"}"});
            </code>
          </pre>
        </div>

        <div className="transform-report">
          <span className="report-dot" aria-hidden="true" />
          <span className="report-label">report</span>
          <span className="report-path">
            openspec/reports/playwright-e2e-search-{"<timestamp>"}.md
          </span>
        </div>
      </div>
    </section>
  );
}
