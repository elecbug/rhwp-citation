#include "manuscript.hpp"
#include "automation.hpp"
#include <cwchar>

using namespace std;
using namespace automation;

bool Caret::same(const Caret& other) const {
    return document == other.document && list == other.list && paragraph == other.paragraph &&
           position == other.position && before == other.before && after == other.after;
}

namespace {
constexpr auto changed = "한글 문서나 커서 위치가 바뀌어 입력하지 않았습니다.";

bool matches(const Object& hwp, HWND window) {
    auto active = hwp.child(L"XHwpWindows").child(L"Active_XHwpWindow");
    return (DWORD)active.get(L"WindowHandle").number() == HandleToULong(window);
}

Object attach(const Target& target) {
    if (!target.active()) throw runtime_error(changed);
    ComPtr<IRunningObjectTable> table;
    ComPtr<IEnumMoniker> entries;
    ComPtr<IBindCtx> context;
    if (FAILED(GetRunningObjectTable(0, &table)) || FAILED(table->EnumRunning(&entries)) ||
        FAILED(CreateBindCtx(0, &context))) throw runtime_error("실행 중인 한글 문서를 조회할 수 없습니다.");
    ComPtr<IMoniker> item;
    while (entries->Next(1, item.ReleaseAndGetAddressOf(), nullptr) == S_OK) {
        LPOLESTR name = nullptr;
        if (FAILED(item->GetDisplayName(context.Get(), nullptr, &name)) || !name) continue;
        const bool hancom = wcsncmp(name, L"!HwpObject.", 11) == 0;
        CoTaskMemFree(name);
        if (!hancom) continue;
        ComPtr<IUnknown> unknown;
        Object hwp;
        if (FAILED(table->GetObject(item.Get(), &unknown)) || FAILED(unknown.As(&hwp.dispatch))) continue;
        try {
            if (matches(hwp, target.window)) return hwp;
        } catch (const runtime_error&) {
            // A different instance may be shutting down.
        }
    }
    throw runtime_error("활성 한글 창에 연결할 수 없습니다. 한글과 도우미를 같은 권한으로 실행하거나 기존 검색 단축키를 사용하세요.");
}

long activeDocument(const Object& hwp) {
    return hwp.child(L"XHwpDocuments").child(L"Active_XHwpDocument").get(L"DocumentID").number();
}

void position(const Object& hwp, Caret& caret) {
    hwp.call(L"GetPos", {&caret.list, &caret.paragraph, &caret.position});
}

wstring withoutBreak(wstring text) {
    while (!text.empty() && (text.back() == L'\r' || text.back() == L'\n')) text.pop_back();
    return text;
}

wstring scan(const Object& hwp, long range) {
    hwp.call(L"InitScan", {0L, range, 0L, 0L, 0L, 0L}).check();
    struct Release {
        const Object& hwp;
        ~Release() { try { hwp.call(L"ReleaseScan"); } catch (...) {} }
    } release{hwp};
    wstring text;
    for (int i = 0; i < 1024; ++i) {
        Value part;
        part.vt = VT_BSTR;
        part.bstrVal = nullptr;
        long status = hwp.call(L"GetText", {&part.bstrVal}).number();
        if (status < 0 || status > 5) throw runtime_error("한글에서 현재 문단을 읽을 수 없습니다.");
        text += part.text();
        if (status <= 1 || status == 3) return withoutBreak(std::move(text));
    }
    throw runtime_error("현재 문단의 범위를 확인할 수 없습니다.");
}

Caret snapshot(const Target& target, const Object& hwp) {
    if (!target.active() || !matches(hwp, target.window)) throw runtime_error(changed);
    if (hwp.get(L"EditMode").number() != 1 || (hwp.get(L"SelectionMode").number() & 15))
        throw runtime_error("편집 가능한 일반 본문에서 블록 선택을 해제하고 커서를 놓으세요.");
    Caret caret;
    caret.document = activeDocument(hwp);
    position(hwp, caret);
    if (caret.list != 0 || caret.position < 0 || caret.paragraph < 0)
        throw runtime_error("자동완성은 한글의 일반 본문에서 사용할 수 있습니다.");
    // Scan each half separately. Inline controls take up HWP positions but
    // are absent in plain text, so splitting a whole paragraph at pos is unsafe.
    if (caret.position) caret.before = scan(hwp, 0x0030);  // paragraph start to caret
    caret.after = scan(hwp, 0x0003);                       // caret to paragraph end
    Caret end;
    position(hwp, end);
    if (end.list != caret.list || end.paragraph != caret.paragraph || end.position != caret.position ||
        !target.active() || activeDocument(hwp) != caret.document) throw runtime_error(changed);
    return caret;
}

void edit(const Target& target, const Caret& expected, const wstring& prefix,
          const wstring& suffix, const wstring& replacement, bool moveInside) {
    const auto hwp = attach(target);
    if (!snapshot(target, hwp).same(expected) || !keysUp()) throw runtime_error(changed);
    const auto action = hwp.child(L"HAction");
    const auto insert = hwp.child(L"HParameterSet").child(L"HInsertText");
    const auto set = insert.child(L"HSet");
    action.call(L"GetDefault", {L"InsertText", set.dispatch.Get()}).check();
    insert.invoke(L"Text", DISPATCH_PROPERTYPUT, {replacement.c_str()});

    const bool select = !prefix.empty() || !suffix.empty();
    const long start = expected.position - (long)prefix.size();
    Caret current;
    position(hwp, current);
    if (start < 0 || current.list != expected.list || current.paragraph != expected.paragraph ||
        current.position != expected.position || activeDocument(hwp) != expected.document ||
        (hwp.get(L"SelectionMode").number() & 15) || !target.active()) throw runtime_error(changed);
    if (select) {
        hwp.call(L"SelectText", {expected.paragraph, start, expected.paragraph,
                                 expected.position + (long)suffix.size()}).check();
    }
    try {
        if (select) {
            if ((hwp.get(L"SelectionMode").number() & 15) != 1) throw runtime_error(changed);
            const auto selected = hwp.call(L"GetTextFile", {L"TEXT", L"saveblock"}).text();
            if (withoutBreak(selected) != prefix + suffix) throw runtime_error(changed);
        }
        if (!target.active() || !keysUp() || activeDocument(hwp) != expected.document) throw runtime_error(changed);
        action.call(L"Execute", {L"InsertText", set.dispatch.Get()}).check();
    } catch (...) {
        if (select && target.active() && activeDocument(hwp) == expected.document) {
            action.call(L"Run", {L"Cancel"});
            hwp.call(L"SetPos", {expected.list, expected.paragraph, expected.position});
        }
        throw;
    }
    if (moveInside && GetForegroundWindow() == target.window && activeDocument(hwp) == expected.document) {
        Caret end;
        position(hwp, end);
        if (end.list == expected.list && end.paragraph == expected.paragraph && end.position == start + (long)replacement.size())
            hwp.call(L"SetPos", {end.list, end.paragraph, end.position - 1}).check();
        else throw runtime_error("인용 입력 결과와 중괄호 안의 커서 위치를 확인하세요.");
    }
}
}

Caret readCaret(const Target& target) {
    return snapshot(target, attach(target));
}

void insertTemplate(const Target& target, const Caret& expected) {
    edit(target, expected, {}, {}, L"\\cite{}", true);
}

void completeKey(const Target& target, const Caret& expected, const wstring& prefix,
                 const wstring& suffix, const wstring& key) {
    // In the usual case insert only the missing tail, preserving the
    // formatting and spelling of the prefix without ever selecting text.
    if (suffix.empty() && key.compare(0, prefix.size(), prefix) == 0) {
        if (key != prefix) edit(target, expected, {}, {}, key.substr(prefix.size()), false);
    } else {
        edit(target, expected, prefix, suffix, key, false);
    }
}
