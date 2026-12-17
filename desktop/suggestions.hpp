#pragma once
#include "engine.hpp"
#include <windows.h>

// A foreground tool window gives arrow keys and clicks to an ordinary
// list box. No global keyboard hook is needed while the menu is open.
class Suggestions {
    HWND owner{}, window{}, list{};
    HFONT regular{}, bold{};
    const std::vector<Record>* rows = nullptr;
    const Completion* query = nullptr;
    int dpi = 96;
    int px(int n) const { return MulDiv(n, dpi, 96); }
    void paint();
    void draw(const DRAWITEMSTRUCT& item);
    void result(int index);
    static LRESULT CALLBACK dispatch(HWND, UINT, WPARAM, LPARAM);
public:
    static constexpr UINT finished = WM_APP + 3;
    static constexpr int cancel = -1, lostFocus = -2;
    ~Suggestions() { close(); }
    void show(HWND parent, HWND document, RECT caret, const std::vector<Record>& data, const Completion& c);
    bool input(const MSG& msg);
    HWND handle() const { return window; }
    void close();
};
