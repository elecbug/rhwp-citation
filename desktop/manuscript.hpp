#pragma once
#include "windows.hpp"
#include <wrl/client.h>

struct DocumentKey {
    long id = 0;
    Microsoft::WRL::ComPtr<IUnknown> identity;
    bool operator==(const DocumentKey& other) const {
        return id == other.id && identity.Get() == other.identity.Get();
    }
    bool operator!=(const DocumentKey& other) const { return !(*this == other); }
};

// A short-lived snapshot, discarded on dismissal or completion. Positions are
// HWP coordinates, not offsets into the plain text of a formatted paragraph.
struct Caret {
    DocumentKey document;
    long list = 0, paragraph = 0, position = 0;
    std::wstring before, after;
    bool same(const Caret& other) const;
};

Caret readCaret(const Target& target);
void insertTemplate(const Target& target, const Caret& expected);
void completeKey(const Target& target, const Caret& expected, const std::wstring& prefix,
                 const std::wstring& suffix, const std::wstring& key);
