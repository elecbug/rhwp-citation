#include "suggestions.hpp"
#include "drawing.hpp"
#include <windowsx.h>
#include <algorithm>
#include <stdexcept>

using namespace std;
using namespace drawing;

namespace {
constexpr wchar_t menuClass[] = L"RhwpCitationSuggestions";
}

void Suggestions::show(HWND parent, HWND document, RECT caret, const vector<Record>& data, const Completion& c) {
    close();
    owner = parent;
    rows = &data;
    query = &c;
    dpi = (int)GetDpiForWindow(document);
    const bool anchored = caret.bottom > caret.top;
    const HMONITOR screen = anchored ? MonitorFromRect(&caret, MONITOR_DEFAULTTONEAREST)
                                     : MonitorFromWindow(document, MONITOR_DEFAULTTONEAREST);
    MONITORINFO monitor{};
    monitor.cbSize = sizeof(monitor);
    if (!GetMonitorInfoW(screen, &monitor))
        throw runtime_error("한글 창이 있는 화면을 찾을 수 없습니다.");
    const RECT area = monitor.rcWork;
    RECT bounds{}, visible{};
    if (!GetWindowRect(document, &bounds) || !IntersectRect(&visible, &bounds, &area))
        throw runtime_error("한글 창이 있는 화면을 찾을 수 없습니다.");
    const int gap = px(4), row = px(46), bar = px(32);
    const int above = caret.top - area.top - gap, below = area.bottom - caret.bottom - gap;
    const int count = clamp((int)c.matches.size(), 1, 7);
    const int available = anchored ? max(above, below) : area.bottom - area.top;
    const int fit = clamp((available - bar - 2) / row, 1, count);
    const int w = min<int>(px(414), area.right - area.left), h = bar + fit * row + 2;
    // Some HWP versions may expose the logical caret through Automation but
    // no screen coordinates. Keep the same key list on the document monitor.
    const int left = anchored ? caret.left - px(8) : (visible.left + visible.right - w) / 2;
    const int top = anchored ? (below >= h ? caret.bottom + gap : caret.top - gap - h)
                             : (visible.top + visible.bottom - h) / 2;
    const int x = clamp<int>(left, area.left, area.right - w);
    const int y = clamp<int>(top, area.top, max<int>(area.top, area.bottom - h));

    WNDCLASSW wc{};
    wc.lpfnWndProc = dispatch;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.lpszClassName = menuClass;
    if (!RegisterClassW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS)
        throw runtime_error("자동완성 창을 등록하지 못했습니다.");
    window = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_TOPMOST, menuClass, L"인용 키 자동완성",
        WS_POPUP | WS_CLIPCHILDREN, x, y, w, h, nullptr, nullptr, wc.hInstance, this);
    if (!window) throw runtime_error("자동완성 창을 열 수 없습니다.");
    auto font = [&](int size, int weight) {
        return CreateFontW(-px(size), 0, 0, 0, weight, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                           OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, L"Malgun Gothic");
    };
    regular = font(13, FW_NORMAL);
    bold = font(15, FW_BOLD);
    if (!c.matches.empty()) {
        list = CreateWindowExW(0, L"LISTBOX", L"인용 키", WS_CHILD | WS_VISIBLE | WS_VSCROLL |
            LBS_OWNERDRAWFIXED | LBS_NODATA | LBS_NOINTEGRALHEIGHT, 1, bar + 1, w - 2, fit * row,
            window, (HMENU)1, wc.hInstance, nullptr);
        if (!list || SendMessageW(list, LB_SETCOUNT, c.matches.size(), 0) < 0)
            throw runtime_error("인용 키 목록을 만들 수 없습니다.");
        SendMessageW(list, LB_SETITEMHEIGHT, 0, row);
        SendMessageW(list, LB_SETCURSEL, 0, 0);
    }
    if (GetForegroundWindow() != document) throw runtime_error("한글 창이 바뀌어 자동완성을 취소했습니다.");
    ShowWindow(window, SW_SHOW);
    SetForegroundWindow(window);
    SetFocus(list ? list : window);
    if (GetForegroundWindow() != window) throw runtime_error("자동완성 창을 활성화할 수 없습니다.");
}

void Suggestions::paint() {
    PAINTSTRUCT ps;
    HDC dc = BeginPaint(window, &ps);
    RECT bounds{};
    GetClientRect(window, &bounds);
    fill(dc, bounds, green);
    const int bar = px(32);
    wstring caption = L"인용 키  ·  " + (query->prefix.empty() ? L"전체" : query->prefix) +
                      L"  (" + to_wstring(query->matches.size()) + L")";
    label(dc, {px(11),1,bounds.right-px(205),bar}, caption, regular, white);
    label(dc, {bounds.right-px(202),1,bounds.right-px(10),bar}, L"↑↓ 이동    Enter 선택    Esc 닫기", regular, white, DT_RIGHT);
    if (query->matches.empty()) {
        RECT r{1, bar + 1, bounds.right - 1, bounds.bottom - 1};
        fill(dc, r, white);
        label(dc, r, L"일치하는 키가 없습니다. Esc로 돌아가세요.", regular, muted, DT_CENTER);
    }
    EndPaint(window, &ps);
}

void Suggestions::draw(const DRAWITEMSTRUCT& item) {
    if (item.itemID >= query->matches.size()) return;
    auto id = query->matches[item.itemID];
    if (id < 0 || (size_t)id >= rows->size()) return;
    const auto& entry = (*rows)[id];
    const RECT r = item.rcItem;
    const bool selected = (item.itemState & ODS_SELECTED) != 0;
    fill(item.hDC, r, selected ? pale : white);
    if (selected) fill(item.hDC, {r.left,r.top,r.left + px(3),r.bottom}, green);
    label(item.hDC, {px(11),r.top+px(2),r.right-px(10),r.top+px(24)}, entry.key, bold, green);
    label(item.hDC, {px(11),r.top+px(23),r.right-px(10),r.bottom-px(3)}, entry.title, regular, selected ? ink : muted);
}

void Suggestions::result(int index) {
    PostMessageW(owner, finished, (WPARAM)(INT_PTR)index, (LPARAM)window);
}

bool Suggestions::input(const MSG& msg) {
    if (!window || (msg.hwnd != window && msg.hwnd != list)) return false;
    if (msg.message == WM_LBUTTONUP && list && msg.hwnd == list) {
        auto index = SendMessageW(list, LB_GETCURSEL, 0, 0);
        RECT r{};
        if (index >= 0 && SendMessageW(list, LB_GETITEMRECT, index, (LPARAM)&r) != LB_ERR &&
            PtInRect(&r, {GET_X_LPARAM(msg.lParam), GET_Y_LPARAM(msg.lParam)})) result((int)index);
        return false; // let the list release mouse capture
    }
    if (msg.message != WM_KEYDOWN) return false;
    if (msg.wParam == VK_ESCAPE) { result(cancel); return true; }
    if (msg.wParam == VK_RETURN || msg.wParam == VK_TAB) {
        if (!(msg.lParam & 0x40000000)) result(list ? (int)SendMessageW(list, LB_GETCURSEL, 0, 0) : cancel);
        return true;
    }
    return false;
}

LRESULT CALLBACK Suggestions::dispatch(HWND h, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_NCCREATE) {
        auto self = static_cast<Suggestions*>(reinterpret_cast<CREATESTRUCTW*>(lp)->lpCreateParams);
        SetWindowLongPtrW(h, GWLP_USERDATA, (LONG_PTR)self);
    }
    auto self = reinterpret_cast<Suggestions*>(GetWindowLongPtrW(h, GWLP_USERDATA));
    if (!self) return DefWindowProcW(h, msg, wp, lp);
    switch (msg) {
    case WM_PAINT: self->paint(); return 0;
    case WM_ERASEBKGND: return 1;
    case WM_MEASUREITEM: reinterpret_cast<MEASUREITEMSTRUCT*>(lp)->itemHeight = self->px(46); return TRUE;
    case WM_DRAWITEM: self->draw(*reinterpret_cast<DRAWITEMSTRUCT*>(lp)); return TRUE;
    case WM_CLOSE: self->result(cancel); return 0;
    case WM_ACTIVATE:
        if (LOWORD(wp) == WA_INACTIVE && self->window) self->result(lostFocus);
        break;
    }
    return DefWindowProcW(h, msg, wp, lp);
}

void Suggestions::close() {
    if (window) {
        HWND h = window;
        window = nullptr;
        DestroyWindow(h);
    }
    if (regular) DeleteObject(regular);
    if (bold) DeleteObject(bold);
    regular = bold = nullptr;
    list = nullptr;
    rows = nullptr;
    query = nullptr;
}
