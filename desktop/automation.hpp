#pragma once
#include <windows.h>
#include <oleauto.h>
#include <wrl/client.h>
#include <algorithm>
#include <stdexcept>
#include <string>
#include <vector>

// Late-bound Hancom Automation. Never instantiate HWP, open a file or
// change the active document. Only attach to the matching running window.
namespace automation {
using Microsoft::WRL::ComPtr;

struct CallError : std::runtime_error {
    HRESULT code;
    CallError(HRESULT result, const char* message) : std::runtime_error(message), code(result) {}
    bool missing() const { return code == DISP_E_UNKNOWNNAME || code == DISP_E_MEMBERNOTFOUND; }
};

struct Value : VARIANT {
    Value() { VariantInit(this); }
    Value(long n) : Value() { vt = VT_I4; lVal = n; }
    Value(long* n) : Value() { vt = VT_I4 | VT_BYREF; plVal = n; }
    Value(BSTR* s) : Value() { vt = VT_BSTR | VT_BYREF; pbstrVal = s; }
    Value(const wchar_t* s) : Value() {
        vt = VT_BSTR;
        bstrVal = SysAllocString(s);
        if (!bstrVal) throw std::bad_alloc();
    }
    Value(IDispatch* p) : Value() { vt = VT_DISPATCH; pdispVal = p; p->AddRef(); }
    Value(Value&& src) noexcept : VARIANT(src) { src.vt = VT_EMPTY; }
    Value(const Value&) = delete;
    Value& operator=(const Value&) = delete;
    ~Value() { VariantClear(this); }

    long number() const {
        Value converted;
        if (FAILED(VariantChangeType(&converted, const_cast<Value*>(this), 0, VT_I4)))
            throw std::runtime_error("한글에서 위치 정보를 읽지 못했습니다.");
        return converted.lVal;
    }
    void check() const {
        if (vt != VT_EMPTY && !number()) throw std::runtime_error("한글이 요청을 거절했습니다. 본문 편집 상태를 확인하세요.");
    }
    std::wstring text() const {
        if (vt != VT_BSTR) throw std::runtime_error("한글에서 본문을 읽지 못했습니다.");
        return bstrVal ? std::wstring(bstrVal, SysStringLen(bstrVal)) : L"";
    }
};

struct Object {
    ComPtr<IDispatch> dispatch;
    Value invoke(const wchar_t* name, WORD flags, std::initializer_list<Value> arguments = {}) const {
        auto member = const_cast<wchar_t*>(name);
        DISPID id, property = DISPID_PROPERTYPUT;
        if (!dispatch) throw std::runtime_error("한글의 활성 문서를 확인할 수 없습니다.");
        HRESULT hr = dispatch->GetIDsOfNames(IID_NULL, &member, 1, LOCALE_USER_DEFAULT, &id);
        if (FAILED(hr)) throw CallError(hr, "이 한글 버전에서는 필요한 오토메이션 기능을 찾을 수 없습니다.");
        // Invoke borrows argument storage in reverse order, including out parameters.
        std::vector<VARIANTARG> reversed(arguments.size());
        std::copy(arguments.begin(), arguments.end(), reversed.rbegin());
        DISPPARAMS args{reversed.data(), nullptr, (UINT)reversed.size(), 0};
        if (flags == DISPATCH_PROPERTYPUT) {
            args.cNamedArgs = 1;
            args.rgdispidNamedArgs = &property;
        }
        Value result;
        hr = dispatch->Invoke(id, IID_NULL, LOCALE_USER_DEFAULT, flags, &args, &result, nullptr, nullptr);
        if (FAILED(hr)) throw CallError(hr, "한글 오토메이션 호출이 실패했습니다. 본문에 커서를 놓고 다시 시도하세요.");
        return result;
    }
    Value get(const wchar_t* name) const { return invoke(name, DISPATCH_PROPERTYGET); }
    Object child(const wchar_t* name, std::initializer_list<Value> args = {}) const {
        auto v = invoke(name, DISPATCH_PROPERTYGET, args);
        if (v.vt == VT_DISPATCH && v.pdispVal) return {v.pdispVal};
        Object result;
        if (v.vt == VT_UNKNOWN && v.punkVal &&
            SUCCEEDED(v.punkVal->QueryInterface(IID_PPV_ARGS(&result.dispatch)))) return result;
        throw std::runtime_error("한글의 활성 문서를 확인할 수 없습니다.");
    }
    Value call(const wchar_t* name, std::initializer_list<Value> args = {}) const {
        return invoke(name, DISPATCH_METHOD, args);
    }
};
}
