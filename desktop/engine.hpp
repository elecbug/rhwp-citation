#pragma once
#include <string>
#include <vector>

struct JSRuntime;
struct JSContext;

std::string utf8(const std::wstring& text);
std::wstring wide(const std::string& text);
std::string resource(int id);

struct Record {
    std::wstring key, title, details;
};

struct Completion {
    bool inside;
    std::wstring prefix, suffix;
    std::vector<int> matches;
};

// The only data crossing into JS consists of UTF-8 strings and row IDs.
class Engine {
    JSRuntime* runtime = nullptr;
    JSContext* context = nullptr;
    unsigned long long deadline = 0;
public:
    Engine();
    ~Engine();
    Engine(const Engine&) = delete;
    Engine& operator=(const Engine&) = delete;
    std::vector<Record> load(const std::wstring& path);
    std::vector<int> search(const std::wstring& query);
    Completion complete(const std::wstring& before, const std::wstring& after);
    std::wstring format(const std::vector<int>& ids, const std::wstring& mode, const std::wstring& value);
};
