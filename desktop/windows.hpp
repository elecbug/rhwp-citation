#pragma once
#include <windows.h>
#include <string>

struct Target {
    HWND window = nullptr;
    HWND control = nullptr;
    DWORD pid = 0;
    std::wstring title;
    static Target capture();
    bool current() const;
    bool active() const;
    bool onlyEditor() const;
    bool differentElevation() const;
    RECT caretRect() const;
    bool focus() const;
    bool paste(DWORD clipboardSequence) const;
};

bool keysUp();
DWORD copyText(HWND owner, const std::wstring& text);
std::wstring pickBib(HWND owner);
std::wstring setting(const wchar_t* key, const wchar_t* initial = L"");
void remember(const wchar_t* key, const std::wstring& value);
