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

    func testFieldIDsShowAsTokensWithoutChangingTheCode() async throws {
        let code = "let id = 'fld-1';\nrecord.getFieldValue(\"fld-2\"); // 'fld-unknown' fld-1"
        let result = try await tokens(in: code, script: "")
        XCTAssertEqual(result.tokens, ["App Category", "Name"])
        XCTAssertEqual(result.code, code)
    }

    func testDeleteRemovesAWholeToken() async throws {
        let result = try await tokens(in: "f('fld-1');", script: "view.dispatch({ selection: { anchor: 9 } }); press('Backspace', 8);")
        XCTAssertEqual(result.code, "f();")
        let forward = try await tokens(in: "f('fld-1');", script: "view.dispatch({ selection: { anchor: 2 } }); press('Delete', 46);")
        XCTAssertEqual(forward.code, "f();")
        let undone = try await tokens(in: "f('fld-1');", script: """
            view.dispatch({ selection: { anchor: 9 } }); press('Backspace', 8);
            const isMac = /Mac/.test(navigator.platform);
            press('z', 90, isMac ? { metaKey: true } : { ctrlKey: true });
            """)
        XCTAssertEqual(undone.code, "f('fld-1');")
        XCTAssertEqual(undone.tokens, ["App Category"])
    }

    func testTheCursorStepsOverAToken() async throws {
        let result = try await tokens(in: "f('fld-1');", script: "view.dispatch({ selection: { anchor: 2 } }); press('ArrowRight', 39);")
        XCTAssertEqual(result.selection, [9, 9])
    }

    func testClickingATokenSelectsIt() async throws {
        let result = try await tokens(in: "f('fld-1');", script: """
            const token = document.querySelector('.cm-fieldToken');
            const { x, y, width, height } = token.getBoundingClientRect();
            for (const type of ['mousedown', 'mouseup', 'click']) {
                (document.querySelector('.cm-fieldToken')).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, clientX: x + width / 2, clientY: y + height / 2 }));
            }
            """)
        XCTAssertEqual(result.selection, [2, 9])
        XCTAssertEqual(result.selectedTokens, 1)
    }

    func testInsertedAndRenamedFieldsShowTheirNames() async throws {
        let inserted = try await tokens(in: "", script: "CodeMirror.insertContent(\"var a_id = 'fld-1';\");")
        XCTAssertEqual(inserted.tokens, ["App Category"])
        let renamed = try await tokens(in: "'fld-1'", script: "CodeMirror.setFieldTokens([{ id: 'fld-1', name: 'Kind' }]);")
        XCTAssertEqual(renamed.tokens, ["Kind"])
    }

    private struct TokenResult {
        let code: String
        let tokens: [String]
        let selection: [Int]
        let selectedTokens: Int
    }

    /// Shows the code in a real editor, runs the script, and returns what the editor has then.
    private func tokens(in code: String, script: String) async throws -> TokenResult {
        let (view, webview) = try await editor()
        view.setLanguage("javascript")
        view.setFieldTokens([
            ["id": "fld-1", "name": "App Category", "detail": "Form: Apps"],
            ["id": "fld-2", "name": "Name"],
        ])
        // The names must still be there after the code is replaced.
        view.setContent(code)
        let result = try await webview.callAsyncJavaScript("""
            const view = CodeMirror.editorView;
            const wait = () => new Promise((resolve) => setTimeout(resolve, 150));
            const press = (key, keyCode, modifiers) => view.contentDOM.dispatchEvent(
                new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true, ...modifiers }));
            await wait();
            \(script)
            await wait();
            const { from, to } = view.state.selection.main;
            return {
                code: view.state.doc.toString(),
                tokens: [...document.querySelectorAll('.cm-fieldToken')].map((token) => token.textContent),
                selection: [from, to],
                selectedTokens: document.querySelectorAll('.cm-fieldToken-selected').length,
            };
            """, contentWorld: .page)
        let values = try XCTUnwrap(result as? [String: Any])
        return TokenResult(
            code: try XCTUnwrap(values["code"] as? String),
            tokens: try XCTUnwrap(values["tokens"] as? [String]),
            selection: try XCTUnwrap(values["selection"] as? [Int]),
            selectedTokens: try XCTUnwrap(values["selectedTokens"] as? Int)
        )
    }

    /// A real editor that has finished loading.
    private func editor() async throws -> (CodeMirrorWebView, WKWebView) {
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
        return (view, webview)
    }

    /// Types the code in a real editor and returns what the completion menu shows.
    private func menu(for code: String) async throws -> [String] {
        let (view, webview) = try await editor()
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
