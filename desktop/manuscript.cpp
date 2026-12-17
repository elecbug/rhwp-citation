#include "manuscript.hpp"
#include "automation.hpp"
#include <cstdio>
#include <cwchar>

using namespace std;
using namespace automation;

bool Caret::same(const Caret& other) const {
    return document == other.document && list == other.list && paragraph == other.paragraph &&
           position == other.position && before == other.before && after == other.after;
}

namespace {
constexpr auto changed = "한글 문서나 커서 위치가 바뀌어 입력하지 않았습니다.";

enum class WindowMatch { Exact, Legacy, Ambiguous, Other };

WindowMatch matchWindow(const Object& hwp, const Target& target) {
    const auto windows = hwp.child(L"XHwpWindows");
    Object active;
    try {
        active = windows.child(L"Active_XHwpWindow");
    } catch (const CallError& e) {
        if (!e.missing()) throw;
        if (windows.get(L"Count").number() != 1) return WindowMatch::Ambiguous;
        active = windows.child(L"Item", {0L});
    }
    try {
        auto handle = static_cast<HWND>(ULongToHandle((DWORD)active.get(L"WindowHandle").number()));
        if (handle == target.window) return WindowMatch::Exact;
        DWORD pid = 0;
        if (handle && GetWindowThreadProcessId(handle, &pid) && pid == target.pid &&
            GetAncestor(handle, GA_ROOT) == target.window) return WindowMatch::Exact;
        return WindowMatch::Other;
    } catch (const CallError& e) {
        // Only an absent API permits the legacy path. A different HWND,
        // a busy application or access denied must not weaken that check.
        if (!e.missing()) throw;
    }
    if (windows.get(L"Count").number() != 1) return WindowMatch::Ambiguous;
    return active.get(L"Visible").number() ? WindowMatch::Legacy : WindowMatch::Other;
}

string errorCode(HRESULT result) {
    char hex[16];
    snprintf(hex, sizeof(hex), "0x%08lX", (unsigned long)result);
    return hex;
}

Object attach(const Target& target) {
    if (!target.active()) throw runtime_error(changed);
    ComPtr<IRunningObjectTable> table;
    ComPtr<IEnumMoniker> entries;
    ComPtr<IBindCtx> context;
    if (FAILED(GetRunningObjectTable(0, &table)) || FAILED(table->EnumRunning(&entries)) ||
        FAILED(CreateBindCtx(0, &context))) throw runtime_error("실행 중인 한글 문서를 조회할 수 없습니다.");
    Object legacy;
    unsigned servers = 0;
    bool ambiguous = false;
    HRESULT failure = S_OK;
    ComPtr<IMoniker> item;
    HRESULT next;
    while ((next = entries->Next(1, item.ReleaseAndGetAddressOf(), nullptr)) == S_OK) {
        LPOLESTR name = nullptr;
        if (FAILED(item->GetDisplayName(context.Get(), nullptr, &name)) || !name) continue;
        const bool hancom = wcsncmp(name, L"!HwpObject.", 11) == 0;
        CoTaskMemFree(name);
        if (!hancom) continue;
        ++servers;
        ComPtr<IUnknown> unknown;
        Object hwp;
        HRESULT hr = table->GetObject(item.Get(), &unknown);
        if (hr == S_OK && unknown) hr = unknown.As(&hwp.dispatch);
        if (FAILED(hr) || !hwp.dispatch) {
            failure = FAILED(hr) ? hr : MK_E_UNAVAILABLE;
            continue;
        }
        try {
            switch (matchWindow(hwp, target)) {
            case WindowMatch::Exact: return hwp;
            case WindowMatch::Legacy: legacy = hwp; break;
            case WindowMatch::Ambiguous: ambiguous = true; break;
            case WindowMatch::Other: break;
            }
        } catch (const CallError& e) {
            failure = e.code;
        } catch (const runtime_error&) {
            failure = E_FAIL;
        }
    }
    if (!target.active()) throw runtime_error(changed);
    if (target.differentElevation())
        throw runtime_error("[HWP-권한] 한글과 도우미의 관리자 권한이 다릅니다. 원고를 저장하고 둘 다 일반 권한으로 다시 실행하세요.");
    if (FAILED(next)) failure = next;
    if (legacy.dispatch && servers == 1 && next == S_FALSE && target.onlyEditor()) return legacy;
    if (legacy.dispatch || ambiguous)
        throw runtime_error("[HWP-창] 한글 창을 구분할 수 없습니다. 원고를 저장하고 한글 창을 하나만 남긴 뒤 다시 시도하세요.");
    if (FAILED(failure))
        throw runtime_error("[HWP-COM " + errorCode(failure) + "] 한글 오토메이션 응답을 확인할 수 없습니다. 한글을 다시 실행하세요.");
    if (!servers)
        throw runtime_error("[HWP-ROT] 실행 중인 한글 오토메이션을 찾지 못했습니다. 한글을 다시 실행하거나 인용 검색을 사용하세요.");
    throw runtime_error("[HWP-창] 활성 창과 연결된 한글 창이 다릅니다. 원하는 문서 본문을 클릭하고 다시 시도하세요.");
}

DocumentKey activeDocument(const Object& hwp) {
    const auto documents = hwp.child(L"XHwpDocuments");
    Object active;
    try {
        active = documents.child(L"Active_XHwpDocument");
    } catch (const CallError& e) {
        if (!e.missing()) throw;
        if (documents.get(L"Count").number() != 1) throw runtime_error("활성 문서를 확인할 수 없습니다. 한글 문서 탭을 하나만 남겨 주세요.");
        active = documents.child(L"Item", {0L});
    }
    DocumentKey key;
    try {
        key.id = active.get(L"DocumentID").number();
    } catch (const CallError& e) {
        if (!e.missing()) throw;
        // IUnknown identity distinguishes even two unsaved documents with
        // identical text. Keep the reference only while completing this key.
        if (FAILED(active.dispatch.As(&key.identity)) || !key.identity)
            throw runtime_error("한글 문서 탭을 확인할 수 없습니다.");
    }
    return key;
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
    // Both reads and edits acquire a fresh, verified object in attach().
    if (!target.active()) throw runtime_error(changed);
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
