#include "drawing.hpp"
#include "engine.hpp"
#include "manuscript.hpp"
#include "suggestions.hpp"
#include "windows.hpp"
#include <commctrl.h>
#include <imm.h>
#include <objbase.h>
#include <shellapi.h>
#include <windowsx.h>
#include <algorithm>
#include <filesystem>
#include <stdexcept>

using namespace std;
using namespace drawing;

namespace {
constexpr wchar_t appClass[] = L"RhwpCitationPicker";
constexpr wchar_t product[] = L"rhwp citation  ·  인용 검색";
constexpr UINT trayMessage = WM_APP + 1;
constexpr UINT popup = WM_APP + 2;
constexpr UINT pasteTimer = 1;
constexpr UINT shortcutTimer = 2;
constexpr int completionHotkey = 21;

enum Id { Search = 101, List, Clear, Open, Reload, Hotkey, Mode, Locator, Preview, Copy, Submit, Empty };
enum TrayId { ShowPicker = 801, SelectFile, AutoPaste, CloseApp, SelectShortcut = 810 };
struct Shortcut { const wchar_t* text; UINT modifiers; UINT key; };
const Shortcut shortcuts[] = {
    {L"Ctrl + Alt + C", MOD_CONTROL | MOD_ALT, 'C'},
    {L"Ctrl + Alt + J", MOD_CONTROL | MOD_ALT, 'J'},
    {L"Ctrl + Shift + F9", MOD_CONTROL | MOD_SHIFT, VK_F9},
    {L"Ctrl + Alt + Space", MOD_CONTROL | MOD_ALT, VK_SPACE},
};
const Shortcut completionKeys[] = {
    {L"Ctrl + Alt + Shift + C", MOD_CONTROL | MOD_ALT | MOD_SHIFT, 'C'},
    {L"Ctrl + Alt + Shift + J", MOD_CONTROL | MOD_ALT | MOD_SHIFT, 'J'},
    {L"Ctrl + Alt + Shift + F9", MOD_CONTROL | MOD_ALT | MOD_SHIFT, VK_F9},
};

wstring textOf(HWND h) {
    wstring value(GetWindowTextLengthW(h) + 1, 0);
    int length = GetWindowTextW(h, value.data(), (int)value.size());
    value.resize(length);
    return value;
}

bool composing(HWND h) {
    HIMC input = ImmGetContext(h);
    if (!input) return false;
    bool active = ImmGetCompositionStringW(input, GCS_COMPSTR, nullptr, 0) > 0;
    ImmReleaseContext(h, input);
    return active;
}

struct Fingerprint {
    FILETIME time{};
    DWORD size = 0;
    bool read(const wstring& file) {
        WIN32_FILE_ATTRIBUTE_DATA attrs{};
        if (!GetFileAttributesExW(file.c_str(), GetFileExInfoStandard, &attrs) ||
            (attrs.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) return false;
        time = attrs.ftLastWriteTime;
        size = attrs.nFileSizeLow;
        return true;
    }
    bool same(const Fingerprint& other) const {
        return size == other.size && CompareFileTime(&time, &other.time) == 0;
    }
};

class Picker {
    Engine engine;
    HWND window = nullptr;
    NOTIFYICONDATAW tray{};
    bool haveTray = false, usePaste = true, modal = false, busy = false, error = false;
    UINT taskbarCreated = RegisterWindowMessageW(L"TaskbarCreated");
    int dpi = 96, width = 0, height = 0, hotkey = -1, mode = 0;
    HFONT regular{}, bold{}, small{}, keyFont{};
    Target target;
    struct Pending {
        Target target;
        DWORD sequence = 0;
        ULONGLONG start = 0;
        bool restoring = false;
    } pending;
    int completionKey = -1;
    enum class Step { Idle, Search, Inspect, Menu, Return, Apply };
    struct ShortcutJob {
        Step step = Step::Idle;
        HWND source = nullptr;
        Target target;
        Caret caret;
        Completion query{};
        ULONGLONG start = 0;
        int row = -1;
    } shortcutJob;
    Suggestions suggestions;

    wstring filename, status, output;
    Fingerprint fingerprint;
    vector<Record> rows;
    vector<int> matches, chosen;

    HWND control(int id) const { return GetDlgItem(window, id); }
    int px(int n) const { return MulDiv(n, dpi, 96); }
    int bottom() const { return height - px(166); }
    int active() const {
        auto index = SendMessageW(control(List), LB_GETCURSEL, 0, 0);
        return index >= 0 && (size_t)index < matches.size() ? matches[index] : -1;
    }
    void message(const wstring& text, bool problem = false) {
        status = text;
        error = problem;
        InvalidateRect(window, nullptr, FALSE);
    }
    void clearFonts() {
        for (HFONT font : {regular, bold, small, keyFont}) if (font) DeleteObject(font);
    }
    void fonts() {
        clearFonts();
        auto face = [&](int size, int weight, const wchar_t* name) {
            return CreateFontW(-px(size), 0, 0, 0, weight, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                               OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, name);
        };
        regular = face(15, FW_NORMAL, L"Malgun Gothic");
        bold = face(15, FW_BOLD, L"Malgun Gothic");
        small = face(13, FW_NORMAL, L"Malgun Gothic");
        keyFont = face(15, FW_SEMIBOLD, L"Consolas");
        for (int id = Search; id <= Empty; ++id) {
            SendMessageW(control(id), WM_SETFONT, (WPARAM)(id == Preview ? keyFont : id == Hotkey ? small : regular), TRUE);
        }
        SendMessageW(control(List), LB_SETITEMHEIGHT, 0, px(62));
    }
    void layout() {
        RECT client;
        GetClientRect(window, &client);
        width = client.right;
        height = client.bottom;
        const int b = bottom(), pad = px(18);
        auto place = [&](int id, int x, int y, int w, int h) {
            MoveWindow(control(id), x, y, max(1, w), max(1, h), TRUE);
        };
        place(Hotkey, width - px(349), px(16), px(140), px(170));
        place(Reload, width - px(203), px(12), px(85), px(33));
        place(Open, width - px(112), px(12), px(94), px(33));
        place(Search, pad, px(57), width - 2 * pad, px(32));
        place(Clear, width - px(112), px(95), px(94), px(29));
        const int listHeight = max(1, (b - px(140)) / px(62)) * px(62);
        for (auto id : {List, Empty}) place(id, pad, px(130), width - 2 * pad, listHeight);
        place(Mode, pad, b + px(14), px(130), px(150));
        place(Locator, px(212), b + px(12), mode == 2 ? width - px(230) : px(110), px(30));
        place(Preview, pad, b + px(52), width - px(262), px(56));
        place(Copy, width - px(232), b + px(60), px(76), px(40));
        place(Submit, width - px(148), b + px(60), px(130), px(40));
        InvalidateRect(window, nullptr, TRUE);
    }
    void paint() {
        PAINTSTRUCT ps;
        HDC dc = BeginPaint(window, &ps);
        int b = bottom();
        fill(dc, {0,0,width,height}, white);
        fill(dc, {0,b,width,height}, RGB(246,249,247));
        fill(dc, {0,b,width,b + 1}, line);
        const auto title = filename.empty() ? L"BibTeX 서지 선택" : filesystem::path(filename).filename().wstring();
        label(dc, {px(19),px(9),width - px(355),px(46)}, title, bold, green);
        wstring info = L"문헌 " + to_wstring(matches.size()) + L" / " + to_wstring(rows.size());
        if (!chosen.empty()) info += L"    ·    " + to_wstring(chosen.size()) + L"편 선택";
        if (usePaste && completionKey >= 0)
            info += wstring(L"     ·     본문 자동완성  ") + completionKeys[completionKey].text;
        label(dc, {px(20),px(93),width - px(118),px(125)}, info, small, muted);
        if (mode != 1) label(dc, {px(156),b + px(8),px(204),b + px(44)}, mode == 2 ? L"경로" : L"쪽", small, ink, DT_RIGHT);
        if (mode != 2) {
            wstring badge = target.window ? L"한글  ·  " + target.title : L"클립보드 복사";
            label(dc, {px(332),b + px(8),width - px(19),b + px(44)}, badge, small, green, DT_RIGHT);
        }
        wstring hint = status;
        if (hint.empty() && hotkey < 0) hint = L"단축키를 등록하지 못했습니다. 위에서 다른 조합을 선택하세요.";
        if (hint.empty() && completionKey < 0) hint = L"알림 영역의 자동완성 단축키 메뉴에서 다른 키 조합을 선택하세요.";
        if (hint.empty()) hint = L"↑↓ 이동     Ctrl+Space 선택     Enter 적용     Esc 숨기기     Ctrl+Q 종료";
        label(dc, {px(19),b + px(115),width - px(18),height - px(5)}, hint, small, error || hotkey < 0 ? red : muted);
        EndPaint(window, &ps);
    }
    void draw(const DRAWITEMSTRUCT& item) {
        HDC dc = item.hDC;
        RECT r = item.rcItem;
        if (item.CtlID == Submit) {
            COLORREF color = item.itemState & ODS_DISABLED ? RGB(134,158,150) :
                item.itemState & ODS_SELECTED ? RGB(9,55,45) : green;
            fill(dc, r, color);
            label(dc, r, textOf(control(Submit)), bold, white, DT_CENTER);
            if (item.itemState & ODS_FOCUS) { InflateRect(&r,-3,-3); DrawFocusRect(dc, &r); }
            return;
        }
        if (item.CtlID != List || item.itemID >= matches.size()) return;
        int id = matches[item.itemID];
        const auto& row = rows.at(id);
        auto selected = find(chosen.begin(), chosen.end(), id);
        bool cursor = item.itemState & ODS_SELECTED;
        fill(dc, r, cursor ? pale : white);
        fill(dc, {r.left,r.bottom-1,r.right,r.bottom}, line);
        if (cursor) fill(dc, {r.left,r.top,r.left + px(3),r.bottom}, green);
        RECT tick{px(12),r.top+px(20),px(35),r.top+px(42)};
        if (selected == chosen.end()) {
            fill(dc, tick, RGB(155,177,168));
            InflateRect(&tick,-px(1),-px(1));
            fill(dc, tick, white);
        } else {
            fill(dc, tick, green);
            label(dc, tick, to_wstring(1 + distance(chosen.begin(), selected)), small, white, DT_CENTER);
        }
        label(dc, {px(45),r.top+px(4),r.right-px(8),r.top+px(29)}, row.title, bold, ink);
        SIZE size{};
        auto old = SelectObject(dc, keyFont);
        GetTextExtentPoint32W(dc, row.key.c_str(), (int)row.key.size(), &size);
        SelectObject(dc, old);
        int stop = min<int>(r.right * 57 / 100, px(47) + size.cx);
        label(dc, {px(45),r.top+px(29),stop,r.bottom-px(6)}, row.key, keyFont, green);
        label(dc, {stop+px(13),r.top+px(29),r.right-px(7),r.bottom-px(6)}, row.details, small, muted);
    }

    void refresh() {
        if (busy) return;
        message(L"");
        vector<int> ids = chosen;
        if (ids.empty() && active() >= 0) ids.push_back(active());
        const bool pageEnabled = mode == 0 && ids.size() == 1;
        HWND field = control(Locator);
        ShowWindow(field, mode == 1 ? SW_HIDE : SW_SHOW);
        EnableWindow(field, mode == 2 || pageEnabled);
        output.clear();
        if (!rows.empty() && (mode == 2 || !ids.empty())) {
            try {
                output = engine.format(ids, mode == 0 ? L"cite" : mode == 1 ? L"keys" : L"references",
                    pageEnabled || mode == 2 ? textOf(field) : L"");
            } catch (const exception& e) { message(wide(e.what()), true); }
        }
        if (!error && mode == 2) message(L"참고문헌 제목 다음 빈 문단에 한 번만 넣으세요. 경로는 원고 폴더 기준입니다.");
        if (ids.size() > 1 && mode == 0 && !textOf(field).empty()) {
            message(L"여러 편을 선택해 쪽 번호를 제외했습니다. 한 편을 선택하면 다시 적용됩니다.");
        }
        SetWindowTextW(control(Preview), output.c_str());
        SetWindowTextW(control(Submit), target.window ? L"한글에 삽입" : L"복사 후 닫기");
        for (int id : {Submit, Copy}) EnableWindow(control(id), !output.empty());
        EnableWindow(control(Clear), !chosen.empty());
        InvalidateRect(control(List), nullptr, FALSE);
        InvalidateRect(control(Submit), nullptr, FALSE);
    }

    void filter() {
        if (busy) return;
        matches.clear();
        if (!rows.empty()) matches = engine.search(textOf(control(Search)));
        HWND list = control(List);
        SendMessageW(list, LB_SETCOUNT, matches.size(), 0);
        if (!matches.empty()) {
            SendMessageW(list, LB_SETCURSEL, 0, 0);
            SendMessageW(list, LB_SETTOPINDEX, 0, 0);
        }
        ShowWindow(list, matches.empty() ? SW_HIDE : SW_SHOW);
        ShowWindow(control(Empty), matches.empty() ? SW_SHOW : SW_HIDE);
        SetWindowTextW(control(Empty), rows.empty() ? L"서지 열기로 .bib 파일을 선택하거나 이 창에 놓으세요." :
            L"검색 결과가 없습니다. 다른 키, 저자명 또는 제목을 입력하세요.");
        refresh();
    }

    void switchMode(int next) {
        if (next == mode) return;
        mode = next;
        const auto name = filesystem::path(filename).filename().wstring();
        SetWindowTextW(control(Locator), mode == 2 ? name.c_str() : L"");
        layout();
        refresh();
        if (mode == 2) {
            SetFocus(control(Locator));
            SendMessageW(control(Locator), EM_SETSEL, 0, -1);
        } else SetFocus(control(Search));
    }

    void load(const wstring& path, bool focusSearch = true) {
        if (path.empty()) return;
        auto full = filesystem::absolute(path);
        if (_wcsicmp(full.extension().c_str(), L".bib") != 0) {
            message(L"UTF-8 형식의 .bib 파일을 선택하세요.", true);
            return;
        }
        auto oldCursor = SetCursor(LoadCursorW(nullptr, IDC_WAIT));
        filename = full.wstring();
        busy = true;
        rows.clear();
        chosen.clear();
        SetWindowTextW(control(Search), L"");
        SetWindowTextW(control(Locator), mode == 2 ? full.filename().c_str() : L"");
        wstring failure;
        try {
            Fingerprint initial, after;
            if (!initial.read(filename)) throw runtime_error(".bib 파일을 찾을 수 없습니다. 서지 열기에서 다시 선택하세요.");
            rows = engine.load(filename);
            if (!after.read(filename) || !initial.same(after))
                throw runtime_error("파일을 읽는 중에 서지가 변경됐습니다. F5로 다시 읽으세요.");
            fingerprint = initial;
            remember(L"Bibliography", filename);
        } catch (const exception& e) {
            rows.clear();
            failure = wide(e.what());
        }
        SetCursor(oldCursor);
        busy = false;
        filter();
        EnableWindow(control(Reload), TRUE);
        if (!failure.empty()) message(failure, true);
        if (focusSearch) SetFocus(control(Search));
    }

    void toggle(int index) {
        if (index < 0 || (size_t)index >= matches.size()) return;
        auto it = find(chosen.begin(), chosen.end(), matches[index]);
        if (it == chosen.end()) chosen.push_back(matches[index]);
        else chosen.erase(it);
        refresh();
    }

    void notify(const wstring& text) {
        if (!haveTray) return;
        auto balloon = tray;
        balloon.uFlags = NIF_INFO;
        balloon.dwInfoFlags = NIIF_INFO;
        lstrcpynW(balloon.szInfoTitle, product, (int)size(balloon.szInfoTitle));
        lstrcpynW(balloon.szInfo, text.c_str(), (int)size(balloon.szInfo));
        Shell_NotifyIconW(NIM_MODIFY, &balloon);
    }

    void hide() {
        auto previous = target;
        target = {};
        if (GetForegroundWindow() == window && !pending.sequence) previous.focus();
        ShowWindow(window, haveTray ? SW_HIDE : SW_MINIMIZE);
    }

    void choose() {
        modal = true;
        const auto path = pickBib(window);
        modal = false;
        if (!path.empty()) load(path);
        SetFocus(control(Search));
    }

    void show(bool shortcut) {
        if (modal || pending.sequence) return;
        stopShortcut();
        target = shortcut && usePaste ? Target::capture() : Target{};
        if (IsIconic(window)) ShowWindow(window, SW_RESTORE);
        ShowWindow(window, SW_SHOW);
        SetForegroundWindow(window);
        Fingerprint current;
        if (!filename.empty() && (rows.empty() || !current.read(filename) || !fingerprint.same(current))) {
            load(filename);
        } else {
            busy = true;
            chosen.clear();
            SetWindowTextW(control(Search), L"");
            if (mode == 0) SetWindowTextW(control(Locator), L"");
            busy = false;
            filter();
        }
        if (hotkey < 0 && !error) message(L"단축키가 이미 사용 중입니다. 다른 키 조합을 선택하세요.", true);
        if (shortcut && !target.window && !error)
            message(usePaste ? L"한글 문서 창을 확인할 수 없어 복사만 합니다. 원하는 곳에서 Ctrl+V를 누르세요."
                             : L"자동 삽입이 꺼져 있습니다. 복사한 후 Ctrl+V로 넣으세요.");
        SetFocus(rows.empty() ? control(Open) : mode == 2 ? control(Locator) : control(Search));
    }

    void finishPaste(bool sent) {
        KillTimer(window, pasteTimer);
        pending = {};
        target = {};
        if (sent) hide();
        else {
            refresh();
            const wstring warning = L"자동 삽입을 중단했습니다. 복사한 내용을 확인하고 한글에 직접 붙여넣으세요.";
            message(warning, true);
            if (GetForegroundWindow() != window) notify(warning);
        }
    }

    void tick() {
        if (!pending.sequence) return;
        if (GetTickCount64() - pending.start > 1600 || GetClipboardSequenceNumber() != pending.sequence) {
            finishPaste(false);
            return;
        }
        if (!pending.restoring) {
            if (GetForegroundWindow() != window) { finishPaste(false); return; }
            if (!keysUp()) return;
            pending.restoring = true;
            if (!pending.target.focus()) finishPaste(false);
            return;
        }
        HWND activeWindow = GetForegroundWindow();
        if (!activeWindow || activeWindow == window) return;
        finishPaste(activeWindow == pending.target.window && pending.target.paste(pending.sequence));
    }

    void deliver(bool copyOnly) {
        if (pending.sequence || output.empty() || GetForegroundWindow() != window) return;
        Fingerprint current;
        if (!current.read(filename) || !fingerprint.same(current)) {
            load(filename);
            if (!rows.empty()) message(L"서지가 변경되어 다시 읽었습니다. 문헌을 다시 선택하세요.");
            return;
        }
        DWORD sequence = copyText(window, output);
        if (copyOnly) { message(L"클립보드에 복사했습니다. Ctrl+V로 붙여넣으세요."); return; }
        if (!target.window) { hide(); return; }
        pending = {target, sequence, GetTickCount64(), false};
        if (!sequence || !SetTimer(window, pasteTimer, 25, nullptr)) finishPaste(false);
    }

    void setShortcut(int index) {
        if (index < 0 || index >= (int)size(shortcuts) || index == hotkey) return;
        const auto& key = shortcuts[index];
        if (RegisterHotKey(window, 1 + index, key.modifiers | MOD_NOREPEAT, key.key)) {
            if (hotkey >= 0) UnregisterHotKey(window, 1 + hotkey);
            hotkey = index;
            remember(L"Hotkey", to_wstring(index));
            message(L"");
        } else message(L"이미 사용 중인 단축키입니다. 다른 조합을 선택하세요.", true);
        SendMessageW(control(Hotkey), CB_SETCURSEL, hotkey < 0 ? index : hotkey, 0);
    }

    void setCompletionKey(int index) {
        if (index == completionKey || index < 0 || index >= (int)size(completionKeys)) return;
        const auto& key = completionKeys[index];
        if (RegisterHotKey(window, completionHotkey + index, key.modifiers | MOD_NOREPEAT, key.key)) {
            if (completionKey >= 0) UnregisterHotKey(window, completionHotkey + completionKey);
            completionKey = index;
            remember(L"CompletionHotkey", to_wstring(index));
            InvalidateRect(window, nullptr, FALSE);
        } else {
            notify(L"자동완성 단축키가 사용 중입니다. 알림 영역의 자동완성 단축키 메뉴에서 다른 조합을 선택하세요.");
        }
    }

    void stopShortcut(const wstring& warning = {}) {
        KillTimer(window, shortcutTimer);
        suggestions.close();
        shortcutJob = {};
        if (!warning.empty()) notify(warning);
    }

    void waitForKeys(Step next) {
        shortcutJob.step = next;
        shortcutJob.start = GetTickCount64();
        if (!SetTimer(window, shortcutTimer, 20, nullptr)) stopShortcut(L"단축키를 처리할 수 없습니다.");
    }

    void startCompletion() {
        if (shortcutJob.step == Step::Menu) { waitForKeys(Step::Return); return; }
        if (shortcutJob.step != Step::Idle || busy) return;
        auto document = Target::capture();
        if (!document.window) return;
        if (!usePaste) { notify(L"알림 영역에서 한글 자동 삽입을 켜면 자동완성을 사용할 수 있습니다."); return; }
        shortcutJob.target = std::move(document);
        waitForKeys(Step::Inspect);
    }

    void chooseCompletion(HWND source, int index) {
        if (shortcutJob.step != Step::Menu || suggestions.handle() != source) return;
        if (index == Suggestions::lostFocus || GetForegroundWindow() != source) { stopShortcut(); return; }
        if (index >= 0 && (size_t)index < shortcutJob.query.matches.size()) shortcutJob.row = shortcutJob.query.matches[index];
        waitForKeys(Step::Return);
    }

    void inspectCaret() {
        auto& job = shortcutJob;
        job.caret = readCaret(job.target);
        job.query = engine.complete(job.caret.before, job.caret.after);
        if (!job.query.inside) {
            insertTemplate(job.target, job.caret);
            stopShortcut();
            return;
        }
        Fingerprint current;
        if (!filename.empty() && (rows.empty() || !current.read(filename) || !fingerprint.same(current))) {
            load(filename, false);
            if (rows.empty()) { stopShortcut(status); return; }
            job.query = engine.complete(job.caret.before, job.caret.after);
        }
        if (rows.empty()) {
            show(false);
            message(L"자동완성에 사용할 .bib 파일을 열고 한글에서 다시 단축키를 누르세요.");
            return;
        }
        const auto caret = job.target.caretRect();
        if (!job.target.active()) { stopShortcut(); return; }
        job.step = Step::Menu;
        suggestions.show(window, job.target.window, caret, rows, job.query);
    }

    void shortcutTick() {
        auto& job = shortcutJob;
        if (job.step == Step::Idle || job.step == Step::Menu) return;
        if (GetTickCount64() - job.start > 1800) { stopShortcut(); return; }
        if (job.step == Step::Search) {
            // Let the editor receive the key-up events for the whole chord.
            // Otherwise it may still treat Ctrl+V as Ctrl+Alt+V on return.
            if (modal || pending.sequence || hotkey < 0 || GetForegroundWindow() != job.source) {
                stopShortcut();
                return;
            }
            if (!keysUp() || (GetAsyncKeyState(shortcuts[hotkey].key) & 0x8000)) return;
            if (job.source == window) { stopShortcut(); hide(); }
            else show(true);
            return;
        }
        if (!job.target.current()) { stopShortcut(); return; }
        if (!keysUp() || (GetAsyncKeyState(completionKeys[completionKey].key) & 0x8000)) return;
        if (job.step == Step::Return) {
            if (GetForegroundWindow() != suggestions.handle() || !job.target.focus()) {
                stopShortcut();
                return;
            }
            // Wait for the document's input queue to regain focus. Destroying
            // the active popup here can block the target's activation.
            job.step = Step::Apply;
            job.start = GetTickCount64();
            return;
        }
        if (job.step == Step::Apply && !job.target.active()) {
            HWND foreground = GetForegroundWindow();
            if (foreground && foreground != job.target.window && foreground != suggestions.handle()) stopShortcut();
            return;
        }
        KillTimer(window, shortcutTimer);
        if (!job.target.active()) { stopShortcut(); return; }
        if (job.step == Step::Inspect) { inspectCaret(); return; }
        if (job.row < 0) { stopShortcut(); return; }
        Fingerprint current;
        if (!current.read(filename) || !fingerprint.same(current)) {
            stopShortcut(L"서지가 변경돼 입력을 중단했습니다. 다시 단축키를 누르세요.");
            return;
        }
        completeKey(job.target, job.caret, job.query.prefix, job.query.suffix, rows.at(job.row).key);
        stopShortcut();
    }

    void installTray() {
        tray.cbSize = sizeof(tray);
        tray.hWnd = window;
        tray.uID = 1;
        tray.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
        tray.uCallbackMessage = trayMessage;
        tray.hIcon = LoadIconW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(1));
        lstrcpynW(tray.szTip, product, (int)size(tray.szTip));
        haveTray = Shell_NotifyIconW(NIM_ADD, &tray);
    }

    void trayMenu() {
        HMENU menu = CreatePopupMenu();
        AppendMenuW(menu, MF_STRING, ShowPicker, L"인용 검색");
        AppendMenuW(menu, MF_STRING, SelectFile, L"서지 열기…");
        AppendMenuW(menu, MF_STRING | (usePaste ? MF_CHECKED : 0), AutoPaste, L"한글에서 호출하면 자동 삽입");
        HMENU keys = CreatePopupMenu();
        for (int i = 0; i < (int)size(completionKeys); ++i)
            AppendMenuW(keys, MF_STRING | (i == completionKey ? MF_CHECKED : 0), SelectShortcut + i, completionKeys[i].text);
        AppendMenuW(menu, MF_POPUP, (UINT_PTR)keys, L"자동완성 단축키");
        AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
        AppendMenuW(menu, MF_STRING, CloseApp, L"종료");
        POINT point;
        GetCursorPos(&point);
        SetForegroundWindow(window);
        int command = TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_RETURNCMD, point.x, point.y, 0, window, nullptr);
        DestroyMenu(menu);
        PostMessageW(window, WM_NULL, 0, 0);
        if (command == ShowPicker) show(false);
        if (command == SelectFile) { show(false); choose(); }
        if (command >= SelectShortcut && command < SelectShortcut + (int)size(completionKeys))
            setCompletionKey(command - SelectShortcut);
        if (command == AutoPaste) {
            usePaste = !usePaste;
            remember(L"AutoPaste", usePaste ? L"1" : L"0");
            target = {};
            refresh();
        }
        if (command == CloseApp) DestroyWindow(window);
    }

    void init() {
        busy = true;
        dpi = (int)GetDpiForWindow(window);
        auto create = [&](int id, const wchar_t* cls, const wchar_t* text, DWORD style, DWORD ex = 0) {
            HWND h = CreateWindowExW(ex, cls, text, WS_CHILD | WS_VISIBLE | style, 0, 0, 1, 1,
                window, (HMENU)(INT_PTR)id, GetModuleHandleW(nullptr), nullptr);
            if (!h) throw runtime_error("검색 창 구성 요소를 만들 수 없습니다.");
            return h;
        };
        auto edit = [&](int id, const wchar_t* hint, DWORD flags = ES_AUTOHSCROLL) {
            HWND h = create(id, L"EDIT", L"", WS_TABSTOP | flags, WS_EX_CLIENTEDGE);
            SendMessageW(h, EM_SETCUEBANNER, TRUE, (LPARAM)hint);
            SendMessageW(h, EM_SETMARGINS, EC_LEFTMARGIN | EC_RIGHTMARGIN, MAKELPARAM(px(6),px(6)));
        };
        const DWORD combo = WS_TABSTOP | CBS_DROPDOWNLIST | WS_VSCROLL;
        edit(Search, L"제목, 저자, 연도, 인용 키 또는 DOI 검색");
        create(List, L"LISTBOX", L"", WS_TABSTOP | WS_VSCROLL | LBS_NODATA | LBS_NOTIFY |
               LBS_NOINTEGRALHEIGHT | LBS_OWNERDRAWFIXED | LBS_WANTKEYBOARDINPUT);
        create(Empty, L"STATIC", L"", SS_CENTER | SS_CENTERIMAGE | SS_NOPREFIX);
        create(Clear, L"BUTTON", L"선택 해제", WS_TABSTOP);
        create(Mode, L"COMBOBOX", L"", combo);
        for (auto s : {L"인용  \\cite", L"키만", L"목록 표지"}) SendMessageW(control(Mode), CB_ADDSTRING, 0, (LPARAM)s);
        SendMessageW(control(Mode), CB_SETCURSEL, 0, 0);
        edit(Locator, L"예) 42-43");
        edit(Preview, L"삽입할 텍스트", ES_READONLY | ES_MULTILINE | ES_AUTOVSCROLL | WS_VSCROLL);
        create(Copy, L"BUTTON", L"복사", WS_TABSTOP);
        create(Submit, L"BUTTON", L"복사 후 닫기", WS_TABSTOP | BS_OWNERDRAW);
        create(Open, L"BUTTON", L"서지 열기…", WS_TABSTOP);
        create(Reload, L"BUTTON", L"새로고침", WS_TABSTOP);
        EnableWindow(control(Reload), FALSE);
        create(Hotkey, L"COMBOBOX", L"", combo);
        for (auto& item : shortcuts) SendMessageW(control(Hotkey), CB_ADDSTRING, 0, (LPARAM)item.text);
        usePaste = setting(L"AutoPaste", L"1") != L"0";
        setShortcut(clamp(_wtoi(setting(L"Hotkey").c_str()), 0, (int)size(shortcuts) - 1));
        DragAcceptFiles(window, TRUE);
        installTray();
        setCompletionKey(clamp(_wtoi(setting(L"CompletionHotkey").c_str()), 0, (int)size(completionKeys) - 1));
        fonts();
        layout();
        busy = false;
    }

    void command(int id, int notification) {
        if (busy || pending.sequence) return;
        if (id == Open && notification == BN_CLICKED) choose();
        if (id == Reload && notification == BN_CLICKED) load(filename);
        if (id == Search && notification == EN_CHANGE) filter();
        if (id == Locator && notification == EN_CHANGE) refresh();
        if (id == List && notification == LBN_SELCHANGE) refresh();
        if (id == List && notification == LBN_DBLCLK) deliver(false);
        if (id == Mode && notification == CBN_SELCHANGE) switchMode((int)SendMessageW(control(Mode), CB_GETCURSEL, 0, 0));
        if (id == Hotkey && notification == CBN_SELCHANGE)
            setShortcut((int)SendMessageW(control(Hotkey), CB_GETCURSEL, 0, 0));
        if (id == Clear && notification == BN_CLICKED) { chosen.clear(); refresh(); SetFocus(control(Search)); }
        if (id == Submit && notification == BN_CLICKED) deliver(false);
        if (id == Copy && notification == BN_CLICKED) deliver(true);
        if (id == IDCANCEL) hide();
    }

    bool handleInput(MSG& msg) {
        if (suggestions.input(msg)) return true;
        if (modal || (msg.hwnd != window && !IsChild(window, msg.hwnd))) return false;
        int id = GetDlgCtrlID(msg.hwnd);
        if (id == List && (msg.message == WM_LBUTTONDOWN || msg.message == WM_LBUTTONDBLCLK) &&
            GET_X_LPARAM(msg.lParam) < px(42)) {
            LRESULT result = SendMessageW(control(List), LB_ITEMFROMPOINT, 0, msg.lParam);
            if (!HIWORD(result) && msg.message == WM_LBUTTONDOWN) {
                SendMessageW(control(List), LB_SETCURSEL, LOWORD(result), 0);
                toggle(LOWORD(result));
            }
            return true;
        }
        if (msg.message != WM_KEYDOWN || composing(msg.hwnd)) return false;
        if ((id == Mode || id == Hotkey) && SendMessageW(msg.hwnd, CB_GETDROPPEDSTATE, 0, 0)) return false;
        const bool ctrl = (GetKeyState(VK_CONTROL) & 0x8000) != 0;
        const bool repeat = (msg.lParam & 0x40000000) != 0;
        if (msg.wParam == VK_ESCAPE) {
            if (pending.sequence) finishPaste(false);
            hide();
        } else if (pending.sequence) return true;
        else if (ctrl && msg.wParam == 'Q') DestroyWindow(window);
        else if (ctrl && msg.wParam == 'O') choose();
        else if (ctrl && msg.wParam >= '1' && msg.wParam <= '3') {
            int next = (int)msg.wParam - '1';
            SendMessageW(control(Mode), CB_SETCURSEL, next, 0);
            switchMode(next);
        } else if (ctrl && msg.wParam == 'L' && mode != 1 && IsWindowEnabled(control(Locator))) {
            SetFocus(control(Locator));
            SendMessageW(control(Locator), EM_SETSEL, 0, -1);
        }
        else if (ctrl && msg.wParam == 'F') {
            SetFocus(control(Search));
            SendMessageW(control(Search), EM_SETSEL, 0, -1);
        } else if (msg.wParam == VK_F5) load(filename);
        else if (msg.wParam == VK_RETURN) {
            if (!repeat) {
                if (id == Open || id == Reload || id == Clear || id == Copy) command(id, BN_CLICKED);
                else deliver((GetKeyState(VK_SHIFT) & 0x8000) != 0);
            }
        } else if (msg.wParam == VK_SPACE && (ctrl || id == List)) {
            if (!repeat) toggle((int)SendMessageW(control(List), LB_GETCURSEL, 0, 0));
        } else if (id == Search && (msg.wParam == VK_UP || msg.wParam == VK_DOWN ||
                   msg.wParam == VK_PRIOR || msg.wParam == VK_NEXT)) {
            if (!matches.empty()) {
                int i = (int)SendMessageW(control(List), LB_GETCURSEL, 0, 0);
                int step = msg.wParam == VK_PRIOR || msg.wParam == VK_NEXT ? 5 : 1;
                i += (msg.wParam == VK_UP || msg.wParam == VK_PRIOR) ? -step : step;
                SendMessageW(control(List), LB_SETCURSEL, clamp(i, 0, (int)matches.size()-1), 0);
                refresh();
            }
        } else return false;
        return true;
    }

    LRESULT process(UINT msg, WPARAM wp, LPARAM lp) {
        switch (msg) {
        case WM_CREATE: init(); return 0;
        case WM_COMMAND: command(LOWORD(wp), HIWORD(wp)); return 0;
        case WM_DRAWITEM: draw(*reinterpret_cast<DRAWITEMSTRUCT*>(lp)); return TRUE;
        case WM_MEASUREITEM: reinterpret_cast<MEASUREITEMSTRUCT*>(lp)->itemHeight = px(62); return TRUE;
        case WM_PAINT: paint(); return 0;
        case WM_ERASEBKGND: return 1;
        case WM_CTLCOLORSTATIC:
            SetBkColor((HDC)wp, white);
            SetTextColor((HDC)wp, (HWND)lp == control(Preview) ? green : muted);
            return (LRESULT)GetStockObject(WHITE_BRUSH);
        case WM_GETMINMAXINFO: {
            auto* info = reinterpret_cast<MINMAXINFO*>(lp);
            info->ptMinTrackSize = {px(575), px(468)};
            return 0;
        }
        case WM_SIZE:
            if (wp != SIZE_MINIMIZED && control(Search)) layout();
            return 0;
        case WM_DPICHANGED: {
            dpi = HIWORD(wp);
            fonts();
            auto rect = reinterpret_cast<RECT*>(lp);
            SetWindowPos(window, nullptr, rect->left, rect->top, rect->right-rect->left, rect->bottom-rect->top, SWP_NOZORDER);
            return 0;
        }
        case WM_ACTIVATE:
            if (LOWORD(wp) == WA_INACTIVE && target.window && !modal && !pending.restoring) {
                target = {};
                refresh();
            }
            break;
        case WM_DROPFILES: {
            stopShortcut();
            HDROP drop = (HDROP)wp;
            vector<wchar_t> name(32768);
            if (DragQueryFileW(drop, 0xffffffff, nullptr, 0) == 1)
                DragQueryFileW(drop, 0, name.data(), (UINT)name.size());
            DragFinish(drop);
            if (name[0]) load(name.data());
            else message(L".bib 파일 하나만 놓으세요.", true);
            return 0;
        }
        case WM_HOTKEY:
            if (!modal && !pending.sequence) {
                if (completionKey >= 0 && wp == (WPARAM)(completionHotkey + completionKey)) {
                    startCompletion();
                } else if (hotkey >= 0 && wp == (WPARAM)(1 + hotkey) && shortcutJob.step == Step::Idle) {
                    shortcutJob.source = GetForegroundWindow();
                    waitForKeys(Step::Search);
                }
            }
            return 0;
        case Suggestions::finished: chooseCompletion((HWND)lp, (int)wp); return 0;
        case WM_TIMER:
            if (wp == pasteTimer) tick();
            if (wp == shortcutTimer) {
                try { shortcutTick(); }
                catch (const exception& e) { stopShortcut(wide(e.what())); }
            }
            return 0;
        case popup: show(false); return 0;
        case trayMessage:
            if (!modal && !pending.sequence) {
                if (lp == WM_LBUTTONUP) show(false);
                if (lp == WM_RBUTTONUP) { stopShortcut(); trayMenu(); }
            }
            return 0;
        case WM_CLOSE:
            if (haveTray) hide();
            else DestroyWindow(window);
            return 0;
        case WM_DESTROY:
            stopShortcut();
            if (completionKey >= 0) UnregisterHotKey(window, completionHotkey + completionKey);
            if (hotkey >= 0) UnregisterHotKey(window, 1 + hotkey);
            if (haveTray) Shell_NotifyIconW(NIM_DELETE, &tray);
            PostQuitMessage(0);
            return 0;
        default:
            if (msg == taskbarCreated) { installTray(); return 0; }
        }
        return DefWindowProcW(window, msg, wp, lp);
    }
    static LRESULT CALLBACK dispatch(HWND h, UINT msg, WPARAM wp, LPARAM lp) {
        if (msg == WM_NCCREATE) {
            auto self = static_cast<Picker*>(reinterpret_cast<CREATESTRUCTW*>(lp)->lpCreateParams);
            self->window = h;
            SetWindowLongPtrW(h, GWLP_USERDATA, (LONG_PTR)self);
        }
        auto self = reinterpret_cast<Picker*>(GetWindowLongPtrW(h, GWLP_USERDATA));
        if (!self) return DefWindowProcW(h, msg, wp, lp);
        try { return self->process(msg, wp, lp); }
        catch (const exception& e) {
            if (msg == WM_CREATE) return -1;
            self->message(wide(e.what()), true);
            return 0;
        }
    }

public:
    ~Picker() { clearFonts(); }
    int run(HINSTANCE instance, const wstring& initial) {
        WNDCLASSW wc{};
        wc.lpfnWndProc = dispatch;
        wc.hInstance = instance;
        wc.lpszClassName = appClass;
        wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        wc.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
        if (!RegisterClassW(&wc)) throw runtime_error("검색 창을 등록할 수 없습니다.");
        RECT available{};
        SystemParametersInfoW(SPI_GETWORKAREA, 0, &available, 0);
        dpi = (int)GetDpiForSystem();
        int w = min<int>(px(820), available.right - available.left);
        int h = min<int>(px(662), available.bottom - available.top);
        if (!CreateWindowExW(0, appClass, product, WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
            (available.left+available.right-w)/2,(available.top+available.bottom-h)/2,
            w,h,nullptr,nullptr,instance,this)) throw runtime_error("검색 창을 시작할 수 없습니다.");
        filename = initial.empty() ? setting(L"Bibliography") : initial;
        show(false);
        MSG msg;
        while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
            try {
                if (handleInput(msg)) continue;
                if (msg.message == WM_KEYDOWN && msg.wParam == VK_TAB && !suggestions.handle() &&
                    IsDialogMessageW(window, &msg)) continue;
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            } catch (const exception& e) { message(wide(e.what()), true); }
        }
        return 0;
    }
};
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
    if (auto previous = FindWindowW(appClass, nullptr)) {
        SetForegroundWindow(previous);
        PostMessageW(previous, popup, 0, 0);
        return 0;
    }
    INITCOMMONCONTROLSEX controls{sizeof(controls), ICC_STANDARD_CLASSES};
    InitCommonControlsEx(&controls);
    HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    int status = 1;
    try {
        int argc = 0;
        auto argv = CommandLineToArgvW(GetCommandLineW(), &argc);
        wstring initial;
        if (argc == 2) initial = argv[1];
        if (argc == 3 && wcscmp(argv[1], L"--bib") == 0) initial = argv[2];
        if (argv) LocalFree(argv);
        Picker picker;
        status = picker.run(instance, initial);
    } catch (const exception& e) {
        MessageBoxW(nullptr, wide(e.what()).c_str(), product, MB_OK | MB_ICONERROR);
    }
    if (SUCCEEDED(com)) CoUninitialize();
    return status;
}
