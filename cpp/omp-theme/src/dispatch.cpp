// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import theme;

namespace {

template <typename... Args>
[[noreturn]] void bad_arity(const char* fn, std::size_t got, std::size_t lowest,
                            std::size_t highest) {
  std::string expected = std::to_string(lowest);
  if (highest != lowest) expected += " to " + std::to_string(highest);
  throw cppan::PortError{"TypeError", std::string(fn) + "() takes " + expected +
                                            " arguments (" + std::to_string(got) + " given)"};
}

}  // namespace

void cppan_register(cppan::Registry& registry) {
  registry.add("normalizeEditorTheme", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("normalizeEditorTheme", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "normalizeEditorTheme", 0);
    return cppan::encode_result(theme::normalizeEditorTheme(arg0));
  });

  registry.add("defaultSelectTheme", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("defaultSelectTheme", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "defaultSelectTheme", 0);
    return cppan::encode_result(theme::defaultSelectTheme(arg0));
  });

  registry.add("editorThemeAdapter", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("editorThemeAdapter", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "editorThemeAdapter", 0);
    return cppan::encode_result(theme::editorThemeAdapter(arg0));
  });

}
