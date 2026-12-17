#pragma once
#include <windows.h>
#include <string>

namespace drawing {
constexpr COLORREF ink = RGB(32, 48, 44), green = RGB(21, 87, 70), muted = RGB(86, 108, 101);
constexpr COLORREF pale = RGB(232, 244, 238), line = RGB(219, 229, 224), white = RGB(255, 255, 255);
constexpr COLORREF red = RGB(161, 46, 27);

inline void fill(HDC dc, RECT rect, COLORREF color) {
    SetDCBrushColor(dc, color);
    FillRect(dc, &rect, (HBRUSH)GetStockObject(DC_BRUSH));
}

inline void label(HDC dc, RECT rect, const std::wstring& text, HFONT font, COLORREF color, UINT align = DT_LEFT) {
    auto old = SelectObject(dc, font);
    SetTextColor(dc, color);
    SetBkMode(dc, TRANSPARENT);
    DrawTextW(dc, text.c_str(), (int)text.size(), &rect,
              align | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
    SelectObject(dc, old);
}
}
