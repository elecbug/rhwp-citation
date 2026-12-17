#include "windows.hpp"
#include <commdlg.h>
#include <oleacc.h>
#include <shlobj.h>
#include <tlhelp32.h>
#include <uiautomationclient.h>
#include <wrl/client.h>
#include <cwchar>
#include <stdexcept>
#include <vector>

using namespace std;

namespace {
// Custom text controls can expose a text range instead of a system caret.
// Only query the focused control in this HWP process. Expanding the range to
// the next character (the closing brace at minimum) doesn't move the cursor.
RECT automationCaret(DWORD pid) {
#ifdef __IUIAutomationTextPattern2_INTERFACE_DEFINED__
    using Microsoft::WRL::ComPtr;
    ComPtr<IUIAutomation> ui;
    ComPtr<IUIAutomationElement> element;
    ComPtr<IUIAutomationTextPattern2> pattern;
    ComPtr<IUIAutomationTextRange> range;
    int process = 0, moved = 0;
    BOOL active = FALSE;
    if (FAILED(CoCreateInstance(__uuidof(CUIAutomation), nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&ui))) ||
        FAILED(ui->GetFocusedElement(&element)) || !element ||
        FAILED(element->get_CurrentProcessId(&process)) || (DWORD)process != pid ||
        FAILED(element->GetCurrentPatternAs(UIA_TextPattern2Id, IID_PPV_ARGS(&pattern))) || !pattern ||
        FAILED(pattern->GetCaretRange(&active, &range)) || !active || !range) return {};
    range->MoveEndpointByUnit(TextPatternRangeEndpoint_End, TextUnit_Character, 1, &moved);
    SAFEARRAY* rects = nullptr;
    if (FAILED(range->GetBoundingRectangles(&rects)) || !rects) return {};
    RECT r{};
    double* v = nullptr;
    if (SafeArrayGetDim(rects) == 1 && rects->rgsabound[0].cElements >= 4 &&
        SafeArrayGetElemsize(rects) == sizeof(double) &&
        SUCCEEDED(SafeArrayAccessData(rects, reinterpret_cast<void**>(&v)))) {
        r = {(LONG)v[0], (LONG)v[1], (LONG)(v[0] + v[2]), (LONG)(v[1] + v[3])};
        SafeArrayUnaccessData(rects);
    }
    SafeArrayDestroy(rects);
    return r;
#else
    (void)pid;
    return {};
#endif
}

wstring titleOf(HWND window) {
    wchar_t title[1024]{};
    GetWindowTextW(window, title, (int)size(title));
    return title;
}

HWND focusedChild(HWND window) {
    GUITHREADINFO state{};
    state.cbSize = sizeof(state);
    if (!GetGUIThreadInfo(GetWindowThreadProcessId(window, nullptr), &state)) return nullptr;
    return state.hwndFocus;
}

bool documentWindow(HWND window, DWORD& pid) {
    if (!window || !IsWindowVisible(window) || !IsWindowEnabled(window) || IsIconic(window) ||
        GetWindow(window, GW_OWNER) || GetAncestor(window, GA_ROOT) != window) return false;
    wchar_t name[128]{};
    if (!GetClassNameW(window, name, (int)size(name)) || !wcscmp(name, L"#32770")) return false;
    GetWindowThreadProcessId(window, &pid);
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return false;
    wchar_t file[4096];
    DWORD length = (DWORD)size(file);
    bool ok = QueryFullProcessImageNameW(process, 0, file, &length);
    CloseHandle(process);
    if (!ok) return false;
    const wchar_t* last = wcsrchr(file, L'\\');
    return _wcsicmp(last ? last + 1 : file, L"Hwp.exe") == 0;
}

bool elevated(HANDLE process, bool& value) {
    HANDLE token = nullptr;
    if (!OpenProcessToken(process, TOKEN_QUERY, &token)) return false;
    TOKEN_ELEVATION info{};
    DWORD size = 0;
    const bool ok = GetTokenInformation(token, TokenElevation, &info, sizeof(info), &size);
    CloseHandle(token);
    if (ok) value = info.TokenIsElevated != 0;
    return ok;
}

BOOL CALLBACK noOtherEditor(HWND h, LPARAM data) {
    const auto& target = *reinterpret_cast<const Target*>(data);
    DWORD pid = 0;
    GetWindowThreadProcessId(h, &pid);
    return h == target.window || pid != target.pid || !documentWindow(h, pid);
}

wstring configPath() {
    wchar_t base[MAX_PATH];
    if (FAILED(SHGetFolderPathW(nullptr, CSIDL_LOCAL_APPDATA, nullptr, SHGFP_TYPE_CURRENT, base))) return {};
    wstring dir = wstring(base) + L"\\rhwp-citation";
    CreateDirectoryW(dir.c_str(), nullptr);
    return dir + L"\\picker.ini";
}
}

Target Target::capture() {
    Target t;
    HWND hwnd = GetForegroundWindow();
    if (!documentWindow(hwnd, t.pid)) return {};
    t.window = hwnd;
    t.control = focusedChild(hwnd);
    t.title = titleOf(hwnd);
    return t;
}

bool Target::current() const {
    DWORD actual = 0;
    return window && documentWindow(window, actual) && pid == actual && titleOf(window) == title;
}

bool Target::differentElevation() const {
    bool picker = false, editor = false;
    if (!elevated(GetCurrentProcess(), picker)) return false;
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return false;
    const bool known = elevated(process, editor);
    CloseHandle(process);
    return known && picker != editor;
}

bool Target::onlyEditor() const {
    // Old automation servers may not expose HWND. Never infer a target by
    // title alone, or overlook a hidden second server in the same session.
    DWORD session = 0;
    if (!ProcessIdToSessionId(pid, &session)) return false;
    HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) return false;
    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof(entry);
    bool found = false;
    for (BOOL more = Process32FirstW(snapshot, &entry); more; more = Process32NextW(snapshot, &entry)) {
        if (_wcsicmp(entry.szExeFile, L"Hwp.exe")) continue;
        if (entry.th32ProcessID == pid) { found = true; continue; }
        DWORD other = 0;
        if (!ProcessIdToSessionId(entry.th32ProcessID, &other) || session == other) {
            CloseHandle(snapshot);
            return false;
        }
    }
    const bool complete = GetLastError() == ERROR_NO_MORE_FILES;
    CloseHandle(snapshot);
    return found && complete && EnumWindows(noOtherEditor, reinterpret_cast<LPARAM>(this)) && active();
}

bool Target::active() const {
    if (!window || GetForegroundWindow() != window || !control || !current() ||
        GetAncestor(control, GA_ROOT) != window) return false;
    GUITHREADINFO state{};
    state.cbSize = sizeof(state);
    if (!GetGUIThreadInfo(GetWindowThreadProcessId(window, nullptr), &state) ||
        state.hwndFocus != control || (state.flags & (GUI_INMENUMODE | GUI_INMOVESIZE | GUI_POPUPMENUMODE |
                                                       GUI_SYSTEMMENUMODE))) return false;
    // Automation commands act on the document, even if the user's keyboard
    // is in a ribbon edit field or a find box in the same HWP window.
    wchar_t name[128]{};
    if (!GetClassNameW(control, name, (int)size(name))) return false;
    if (!_wcsicmp(name, L"Edit") || !_wcsnicmp(name, L"RichEdit", 8)) {
        const auto style = GetWindowLongPtrW(control, GWL_STYLE);
        return (style & ES_MULTILINE) && !(style & (ES_READONLY | ES_PASSWORD));
    }
    return _wcsicmp(name, L"ComboBox") && _wcsicmp(name, L"ComboBoxEx32") && _wcsicmp(name, L"ToolbarWindow32");
}

RECT Target::caretRect() const {
    RECT bounds{}, caret{};
    if (!active() || !GetWindowRect(window, &bounds)) return {};
    const auto visible = [&] {
        return caret.bottom > caret.top && PtInRect(&bounds, {caret.left, caret.top});
    };
    GUITHREADINFO state{};
    state.cbSize = sizeof(state);
    if (GetGUIThreadInfo(GetWindowThreadProcessId(window, nullptr), &state) && state.hwndCaret &&
        GetAncestor(state.hwndCaret, GA_ROOT) == window) {
        caret = state.rcCaret;
        MapWindowPoints(state.hwndCaret, nullptr, reinterpret_cast<POINT*>(&caret), 2);
        if (visible()) return caret;
    }
    // Some editors draw their own caret but publish its screen coordinates
    // through Microsoft Active Accessibility.
    for (HWND h : {control, window}) {
        IAccessible* object = nullptr;
        if (FAILED(AccessibleObjectFromWindow(h, OBJID_CARET, IID_IAccessible,
                                             reinterpret_cast<void**>(&object))) || !object) continue;
        VARIANT child{};
        child.vt = VT_I4;
        child.lVal = CHILDID_SELF;
        long x = 0, y = 0, w = 0, hgt = 0;
        HRESULT result = object->accLocation(&x, &y, &w, &hgt, child);
        object->Release();
        caret = {x, y, x + w, y + hgt};
        if (result == S_OK && visible()) return caret;
    }
    caret = automationCaret(pid);
    return visible() && active() ? caret : RECT{};
}

bool Target::focus() const {
    // Activation across input queues is asynchronous. The timer waits for
    // the actual target before paste() checks it again at dispatch time.
    return current() && SetForegroundWindow(window);
}

bool keysUp() {
    for (int key : {VK_MENU, VK_CONTROL, VK_SHIFT, VK_LWIN, VK_RWIN, VK_RETURN, VK_LBUTTON, VK_TAB, VK_ESCAPE, (int)'V', (int)'C'}) {
        if (GetAsyncKeyState(key) & 0x8000) return false;
    }
    return true;
}

bool Target::paste(DWORD sequence) const {
    // Re-check both the top-level document and the focused child immediately
    // before dispatch. Never find a replacement HWP process or retry a paste.
    if (!current() || !keysUp() || (control && focusedChild(window) != control) ||
        !sequence || sequence != GetClipboardSequenceNumber() || GetForegroundWindow() != window) return false;
    INPUT input[4]{};
    for (int i = 0; i < 4; ++i) {
        input[i].type = INPUT_KEYBOARD;
        input[i].ki.wVk = i == 0 || i == 3 ? VK_CONTROL : 'V';
        if (i >= 2) input[i].ki.dwFlags = KEYEVENTF_KEYUP;
    }
    UINT count = SendInput(4, input, sizeof(INPUT));
    if (count > 0 && count < 4) SendInput(2, input + 2, sizeof(INPUT));
    return count == 4;
}

DWORD copyText(HWND owner, const wstring& text) {
    size_t bytes = (text.size() + 1) * sizeof(wchar_t);
    HGLOBAL data = GlobalAlloc(GMEM_MOVEABLE, bytes);
    void* ptr = data ? GlobalLock(data) : nullptr;
    if (!ptr) {
        if (data) GlobalFree(data);
        throw runtime_error("복사할 메모리가 부족합니다.");
    }
    memcpy(ptr, text.c_str(), bytes);
    GlobalUnlock(data);
    bool opened = OpenClipboard(owner);
    bool ok = opened && EmptyClipboard() && SetClipboardData(CF_UNICODETEXT, data);
    if (opened) CloseClipboard();
    if (!ok) {
        GlobalFree(data);
        throw runtime_error("클립보드를 사용할 수 없습니다. 잠시 뒤 다시 시도하세요.");
    }
    return GetClipboardSequenceNumber();
}

wstring pickBib(HWND owner) {
    vector<wchar_t> file(32768);
    OPENFILENAMEW dialog{};
    dialog.lStructSize = sizeof(dialog);
    dialog.hwndOwner = owner;
    dialog.lpstrFilter = L"BibTeX (*.bib)\0*.bib\0\0";
    dialog.lpstrTitle = L"인용할 BibTeX 서지 선택";
    dialog.lpstrFile = file.data();
    dialog.nMaxFile = (DWORD)file.size();
    dialog.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_DONTADDTORECENT;
    return GetOpenFileNameW(&dialog) ? file.data() : L"";
}

wstring setting(const wchar_t* key, const wchar_t* initial) {
    const auto path = configPath();
    if (path.empty()) return initial;
    vector<wchar_t> buf(32768);
    GetPrivateProfileStringW(L"Picker", key, initial, buf.data(), (DWORD)buf.size(), path.c_str());
    return buf.data();
}

void remember(const wchar_t* key, const wstring& value) {
    const auto path = configPath();
    if (path.empty()) return;
    HANDLE file = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file != INVALID_HANDLE_VALUE) {
        // A UTF-16 BOM lets the Win32 profile API round-trip Korean paths.
        const WORD bom = 0xfeff;
        DWORD written;
        WriteFile(file, &bom, sizeof(bom), &written, nullptr);
        CloseHandle(file);
    }
    WritePrivateProfileStringW(L"Picker", key, value.c_str(), path.c_str());
}
