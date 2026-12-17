#include "engine.hpp"
#include <windows.h>
#include <quickjs.h>
#include <filesystem>
#include <fstream>
#include <stdexcept>

using namespace std;

string utf8(const wstring& text) {
    if (text.empty()) return {};
    int n = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.data(), (int)text.size(), nullptr, 0, nullptr, nullptr);
    if (!n) throw runtime_error("유니코드 문자를 확인하세요.");
    string result(n, 0);
    WideCharToMultiByte(CP_UTF8, 0, text.data(), (int)text.size(), result.data(), n, nullptr, nullptr);
    return result;
}

wstring wide(const string& text) {
    if (text.empty()) return {};
    int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), (int)text.size(), nullptr, 0);
    if (!n) throw runtime_error("UTF-8을 읽을 수 없습니다.");
    wstring result(n, 0);
    MultiByteToWideChar(CP_UTF8, 0, text.data(), (int)text.size(), result.data(), n);
    return result;
}

string resource(int id) {
    auto file = FindResourceW(nullptr, MAKEINTRESOURCEW(id), RT_RCDATA);
    auto data = file ? LoadResource(nullptr, file) : nullptr;
    if (!data) throw runtime_error("내장 파일을 찾을 수 없습니다.");
    return string((const char*)LockResource(data), SizeofResource(nullptr, file));
}

namespace {
string asString(JSContext* ctx, JSValue value) {
    size_t length;
    const char* text = JS_ToCStringLen(ctx, &length, value);
    if (!text) throw runtime_error("서지 문자열을 처리할 수 없습니다.");
    string s(text, length);
    JS_FreeCString(ctx, text);
    return s;
}

struct Value {
    JSContext* ctx;
    JSValue v;
    Value(JSContext* c, JSValue value) : ctx(c), v(value) {
        if (JS_IsException(v)) {
            JSValue error = JS_GetException(ctx);
            string message = asString(ctx, error);
            JS_FreeValue(ctx, error);
            if (message.rfind("Error: ", 0) == 0) message.erase(0, 7);
            throw runtime_error(message);
        }
    }
    ~Value() { JS_FreeValue(ctx, v); }
    Value(const Value&) = delete;
    Value& operator=(const Value&) = delete;
    Value property(const char* key) const { return {ctx, JS_GetPropertyStr(ctx, v, key)}; }
    Value at(unsigned i) const { return {ctx, JS_GetPropertyUint32(ctx, v, i)}; }
    wstring text() const { return wide(asString(ctx, v)); }
    int number() const {
        int32_t n;
        if (!JS_IsNumber(v) || JS_ToInt32(ctx, &n, v) < 0) throw runtime_error("서지 항목 번호를 확인하세요.");
        return n;
    }
    vector<int> indices() const {
        const int count = property("length").number();
        vector<int> matches;
        matches.reserve(count);
        for (int i = 0; i < count; i++) matches.push_back(at(i).number());
        return matches;
    }
};

Value call(JSContext* ctx, const char* name, int count, JSValue* args) {
    Value global(ctx, JS_GetGlobalObject(ctx));
    auto picker = global.property("Picker");
    auto fn = picker.property(name);
    return {ctx, JS_Call(ctx, fn.v, picker.v, count, args)};
}
}

Engine::Engine() {
    runtime = JS_NewRuntime();
    if (!runtime) throw runtime_error("JavaScript 엔진을 열 수 없습니다.");
    JS_SetMemoryLimit(runtime, 384 * 1024 * 1024);
    JS_SetMaxStackSize(runtime, 2 * 1024 * 1024);
    try {
        context = JS_NewContext(runtime);
        if (!context) throw runtime_error("서지 처리기를 열 수 없습니다.");
        JS_SetInterruptHandler(runtime, [](JSRuntime*, void* self) -> int {
            return GetTickCount64() > static_cast<Engine*>(self)->deadline;
        }, this);
        deadline = GetTickCount64() + 5000;
        // Only the build-time bundle is code. The .bib is always a string argument.
        auto script = resource(101);
        Value loaded(context, JS_Eval(context, script.c_str(), script.size(), "picker.js", JS_EVAL_TYPE_GLOBAL));
    } catch (...) {
        if (context) JS_FreeContext(context);
        JS_FreeRuntime(runtime);
        throw;
    }
}

Engine::~Engine() {
    JS_FreeContext(context);
    JS_FreeRuntime(runtime);
}

vector<Record> Engine::load(const wstring& path) {
    ifstream in(filesystem::path(path), ios::binary | ios::ate);
    if (!in) throw runtime_error(".bib 파일을 열 수 없습니다. 파일 위치와 권한을 확인하세요.");
    const streamoff size = in.tellg();
    if (size <= 0) throw runtime_error(".bib 파일이 비어 있습니다.");
    if (size > 32 * 1024 * 1024) throw runtime_error("데스크톱에서는 32 MB 이하의 .bib을 열 수 있습니다.");
    string data((size_t)size, 0);
    if (!in.seekg(0).read(data.data(), size)) throw runtime_error(".bib을 다시 열어 주세요.");
    if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, data.data(), (int)size, nullptr, 0) || data.find('\0') != string::npos)
        throw runtime_error(".bib 파일을 UTF-8로 저장하세요.");
    deadline = GetTickCount64() + 30000;
    Value arg(context, JS_NewStringLen(context, data.data(), data.size()));
    auto rows = call(context, "load", 1, &arg.v);
    const int n = rows.property("length").number();
    vector<Record> records;
    records.reserve(n);
    for (int i = 0; i < n; i++) {
        auto r = rows.at(i);
        records.push_back({r.property("key").text(), r.property("title").text(), r.property("details").text()});
    }
    return records;
}

vector<int> Engine::search(const wstring& query) {
    deadline = GetTickCount64() + 3000;
    Value arg(context, JS_NewString(context, utf8(query).c_str()));
    return call(context, "search", 1, &arg.v).indices();
}

Completion Engine::complete(const wstring& before, const wstring& after) {
    deadline = GetTickCount64() + 3000;
    Value left(context, JS_NewString(context, utf8(before).c_str()));
    Value right(context, JS_NewString(context, utf8(after).c_str()));
    JSValue args[] = {left.v, right.v};
    auto result = call(context, "complete", 2, args);
    return {JS_ToBool(context, result.property("inside").v) == 1,
            result.property("prefix").text(), result.property("suffix").text(),
            result.property("matches").indices()};
}

wstring Engine::format(const vector<int>& ids, const wstring& mode, const wstring& value) {
    deadline = GetTickCount64() + 3000;
    Value rows(context, JS_NewArray(context));
    for (unsigned i = 0; i < ids.size(); i++) {
        if (JS_SetPropertyUint32(context, rows.v, i, JS_NewInt32(context, ids[i])) < 0)
            throw runtime_error("문헌 선택을 처리할 수 없습니다.");
    }
    Value type(context, JS_NewString(context, utf8(mode).c_str()));
    Value arg(context, JS_NewString(context, utf8(value).c_str()));
    JSValue params[] = {rows.v, type.v, arg.v};
    return call(context, "format", 3, params).text();
}
