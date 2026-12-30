import ts from "typescript";

/**
 * Static code-quality metrics for generated Playwright spec source.
 * Report-only metrics used by benchmarks; not quality gates by themselves.
 */
export function analyzeSpec(text, filePath) {
  const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true);
  const tests = [];
  let totalExpects = 0;
  let maxNesting = 0;
  let exactStatusAssertions = 0;

  function tokenize(code) {
    return (
      code.match(/[A-Za-z_$][\w$]*|\d+|"[^"]*"|'[^']*'|`[^`]*`/g) || []
    ).map((token) => token.replace(/^['"`]|['"`]$/g, ""));
  }

  function shingles(tokens) {
    if (tokens.length < 4) return new Set(tokens);
    const result = new Set();
    for (let i = 0; i <= tokens.length - 4; i += 1) {
      result.add(tokens.slice(i, i + 4).join(" "));
    }
    return result;
  }

  function similarity(a, b) {
    if (!a.size || !b.size) return 0;
    let intersection = 0;
    for (const token of a) {
      if (b.has(token)) intersection += 1;
    }
    return intersection / (a.size + b.size - intersection);
  }

  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "expect"
    ) {
      totalExpects += 1;
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "test"
    ) {
      const titleArg = node.arguments[0];
      const title =
        titleArg &&
        (ts.isStringLiteral(titleArg) ||
          ts.isNoSubstitutionTemplateLiteral(titleArg))
          ? titleArg.text
          : null;
      const callback = node.arguments[1];
      let expects = 0;
      let testMaxDepth = 0;
      function scanInside(child, depth) {
        if (
          ts.isCallExpression(child) &&
          ts.isIdentifier(child.expression) &&
          child.expression.text === "expect"
        ) {
          expects += 1;
        }
        const control =
          ts.isIfStatement(child) ||
          ts.isForStatement(child) ||
          ts.isForOfStatement(child) ||
          ts.isWhileStatement(child) ||
          ts.isTryStatement(child) ||
          ts.isSwitchStatement(child);
        const nextDepth = control ? depth + 1 : depth;
        if (control) {
          testMaxDepth = Math.max(testMaxDepth, nextDepth);
          maxNesting = Math.max(maxNesting, nextDepth);
        }
        ts.forEachChild(child, (grandchild) =>
          scanInside(grandchild, nextDepth),
        );
      }
      if (callback) scanInside(callback, 0);
      const startLine =
        sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const endLine = sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
      tests.push({
        title,
        startLine,
        endLine,
        lines: endLine - startLine + 1,
        expects,
        maxDepth: testMaxDepth,
        fingerprint: shingles(tokenize(callback ? callback.getText(sf) : "")),
      });
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);

  const localHelperCount = sf.statements.filter((statement) => {
    if (ts.isFunctionDeclaration(statement)) return true;
    if (!ts.isVariableStatement(statement)) return false;
    return statement.declarationList.declarations.some(
      (decl) =>
        decl.initializer &&
        (ts.isArrowFunction(decl.initializer) ||
          ts.isFunctionExpression(decl.initializer)),
    );
  }).length;

  const meaningfulLines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length >= 16 && !line.startsWith("//") && !line.startsWith("import"),
    );
  const counts = new Map();
  for (const line of meaningfulLines) {
    counts.set(line, (counts.get(line) || 0) + 1);
  }
  const repeatedLines = meaningfulLines.filter(
    (line) => (counts.get(line) || 0) > 1,
  ).length;
  const duplicateLineRatio = meaningfulLines.length
    ? repeatedLines / meaningfulLines.length
    : 0;

  for (const match of text.matchAll(
    /expect\([^)]*\.status\(\)\)\.toBe\((\d{3})\)/g,
  )) {
    void match;
    exactStatusAssertions += 1;
  }

  const testCount = tests.length;
  const totalTestLines = tests.reduce((sum, item) => sum + item.lines, 0);
  const titled = tests.filter((item) => item.title);
  const duplicateTestTitles = titled.length - new Set(titled.map((item) => item.title)).size;
  const nearDuplicatePairs = [];
  for (let i = 0; i < tests.length; i += 1) {
    for (let j = i + 1; j < tests.length; j += 1) {
      const value = similarity(tests[i].fingerprint, tests[j].fingerprint);
      if (value >= 0.8) {
        nearDuplicatePairs.push({
          a: tests[i].title,
          b: tests[j].title,
          similarity: Number(value.toFixed(3)),
        });
      }
    }
  }
  return {
    testCount,
    linesPerTest: testCount ? totalTestLines / testCount : 0,
    longestTestLines: testCount
      ? Math.max(...tests.map((item) => item.lines))
      : 0,
    maxNesting,
    expectsPerTest: testCount
      ? tests.reduce((sum, item) => sum + item.expects, 0) / testCount
      : 0,
    totalExpects,
    exactStatusAssertions,
    rawRequestCalls: (
      text.match(/\brequest\.(get|post|patch|put|delete)\(/g) || []
    ).length,
    localHelperCount,
    duplicateLineRatio,
    duplicateTestTitles,
    nearDuplicatePairs,
    parseErrors: sf.parseDiagnostics ? sf.parseDiagnostics.length : 0,
    testTitles: tests.map((item) => item.title).filter(Boolean),
  };
}
