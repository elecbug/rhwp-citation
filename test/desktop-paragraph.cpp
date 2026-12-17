#include "../desktop/paragraph.hpp"
#include <cassert>
#include <string>

using namespace std;
using namespace manuscript;

// Simulate the text returned by HWP without requiring a Windows installation.
// Scanning up to the implicit caret (0x30) can include the closing brace.
enum class Reply { Normal, Whole, Overlap, Shifted, Empty, Unsupported };

void verify(Reply reply, const wstring& before, const wstring& after, long controls) {
    const long para = 3, pos = controls + static_cast<long>(before.size());
    const wstring text = before + after;
    bool selected = false;
    auto scan = [&](long range, long sp, long start, long ep, long end) -> optional<wstring> {
        if (range == 0x33) return text;
        if (range == 0x31) assert(ep == para && end == pos);
        else assert(range == 0x13 && sp == para && start == pos);
        if (reply == Reply::Unsupported) return nullopt;
        if (reply == Reply::Empty) return L"";
        if (reply == Reply::Whole) return text;
        if (reply == Reply::Overlap && range == 0x31) return before + after.substr(0, 1);
        if (reply == Reply::Shifted)
            return range == 0x31 ? text.substr(0, before.size() - 1) : text.substr(before.size() - 1);
        return range == 0x31 ? before : after;
    };
    auto result = readParagraph(para, pos, scan, [&] {
        selected = true;
        return Paragraph{before, after};
    });
    assert(result && result->before == before && result->after == after);
    if (reply == Reply::Normal && !controls) assert(!selected);
}

int main() {
    for (auto mode : {Reply::Normal, Reply::Whole, Reply::Overlap, Reply::Shifted,
                      Reply::Empty, Reply::Unsupported}) {
        for (long controls : {0L, 16L}) {
            verify(mode, L"\\cite{", L"}", controls);
            verify(mode, L"\\cite{lee", L"}", controls);
            verify(mode, L"\\cite{kim, le", L"eOld} 뒤", controls);
            verify(mode, L"앞 \\cite[9-11]{lee", L"} 뒤", controls);
            verify(mode, L"\\cite{lee}", L" 다음", controls);
        }
    }
    verify(Reply::Normal, L"", L"본문", 0);
    verify(Reply::Normal, L"본문", L"", 0);
    // No affirmative evidence for inserting a template when both selection
    // commands quietly fail even though the scan reports a citation.
    auto whole = [](auto...) -> optional<wstring> { return L"\\cite{lee}"; };
    assert(!readParagraph(0, 9, whole, [] { return Paragraph{}; }));
    assert(!readParagraph(0, 9, whole, [] { return Paragraph{L"", L"}"}; }));
    auto failed = [](auto...) -> optional<wstring> { return nullopt; };
    assert(!readParagraph(0, 9, failed, [] { return Paragraph{}; }));
    assert(!readParagraph(0, 9, failed, [] { return Paragraph{L"", L"}"}; }));
}
