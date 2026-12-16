#include "windows.hpp"
#include <commdlg.h>
#include <shlobj.h>
#include <cwchar>
#include <stdexcept>
#include <vector>

using namespace std;

namespace {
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

bool Target::focus() const {
    // Activation across input queues is asynchronous. The timer waits for
    // the actual target before paste() checks it again at dispatch time.
    return current() && SetForegroundWindow(window);
}

bool keysUp() {
    for (int key : {VK_MENU, VK_CONTROL, VK_SHIFT, VK_LWIN, VK_RWIN, VK_RETURN, VK_LBUTTON, (int)'V'}) {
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
