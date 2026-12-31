import WebKit
import XCTest

@testable import CodeMirror

/// Checks the built editor. The tests for working out types are in src/typedCompletions.test.mjs.
@MainActor
final class CodeMirrorTests: XCTestCase {
    func testTypingADotListsOnlyWhatBelongsToTheObject() async throws {
        let labels = try await menu(for: "form.")
        XCTAssertEqual(labels, ["getFieldNamed(name)", "name"])
    }

    func testDocumentIsNotTheWebPage() async throws {
        let labels = try await menu(for: "document.")
        XCTAssertEqual(labels, ["fetchForms()"])
    }

    /// Types the code in a real editor and returns what the completion menu shows.
    private func menu(for code: String) async throws -> [String] {
        let view = CodeMirrorWebView(frame: CGRect(x: 0, y: 0, width: 600, height: 400))
        let webview = try XCTUnwrap(view.subviews.compactMap { $0 as? WKWebView }.first)
        // Outside an app, the web view can only read the editor's script if it's given access to its folder.
        let folder = try XCTUnwrap(Bundle.module.url(forResource: "build", withExtension: nil))
        webview.loadFileURL(folder.appendingPathComponent("index.html"), allowingReadAccessTo: folder)
        var isReady = false
        for _ in 0..<100 where !isReady {
            try await Task.sleep(nanoseconds: 100_000_000)
            isReady = try await webview.evaluateJavaScript("typeof CodeMirror !== 'undefined'") as? Bool ?? false
        }
        XCTAssertTrue(isReady, "The editor didn't load")
        view.setCompletions(
            [
                ["label": "form", "type": "variable", "returns": "Form"],
                ["label": "document", "type": "variable", "returns": "Document"],
                ["label": "name", "type": "property", "class": "Form", "returns": "String"],
                ["label": "fetchForms()", "type": "function", "class": "Document", "returns": "Form[]"],
            ],
            snippets: [["getFieldNamed('${Name}')": ["label": "getFieldNamed(name)", "type": "function", "class": "Form", "returns": "Field"]]]
        )
        let script = """
            const view = CodeMirror.editorView;
            CodeMirror.setLanguage('javascript');
            view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: code.slice(0, -1) } });
            const end = view.state.doc.length;
            view.dispatch({ changes: { from: end, insert: code.slice(-1) }, selection: { anchor: end + 1 }, userEvent: 'input.type' });
            for (let attempt = 0; attempt < 50; attempt++) {
                await new Promise((resolve) => setTimeout(resolve, 100));
                const labels = [...document.querySelectorAll('.cm-tooltip-autocomplete .cm-completionLabel')];
                if (labels.length) return labels.map((label) => label.textContent);
            }
            return [];
            """
        let result = try await webview.callAsyncJavaScript(script, arguments: ["code": code], contentWorld: .page)
        return try XCTUnwrap(result as? [String])
    }
}
