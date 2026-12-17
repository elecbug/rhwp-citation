#pragma once
#include <cstddef>
#include <optional>
#include <string>
#include <utility>

namespace manuscript {
struct Paragraph {
    std::wstring before, after;
};

// Always specify the HWP paragraph and offset for both scan boundaries.
// Even two scans that agree with the whole paragraph can be off by one.
// Hidden controls also take HWP positions without appearing in plain text.
template<class Scan, class Selected>
std::optional<Paragraph> readParagraph(long para, long pos, Scan scan, Selected selected) {
    const auto offset = static_cast<std::size_t>(pos);
    const auto whole = scan(0x0033L, 0L, 0L, 0L, 0L);
    if (whole && pos == 0) return Paragraph{L"", *whole};
    if (whole) {
        auto left = scan(0x0031L, 0L, 0L, para, pos);
        if (left && left->size() == offset && whole->compare(0, offset, *left) == 0) {
            auto right = scan(0x0013L, para, pos, 0L, 0L);
            if (right && whole->compare(offset, std::wstring::npos, *right) == 0)
                return Paragraph{std::move(*left), std::move(*right)};
        }
    }
    auto verified = selected();
    if (verified.before.size() > offset) return std::nullopt;
    if (!whole && offset && verified.before.empty()) return std::nullopt;
    // A selection action can silently do nothing. Do not infer that the
    // caret is at a paragraph edge when part of a known paragraph is missing.
    if (whole && !whole->empty() && (verified.before.empty() || verified.after.empty()) &&
        verified.before + verified.after != *whole) return std::nullopt;
    return verified;
}
}
