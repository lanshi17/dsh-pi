// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import i18n;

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
  registry.add("isLocale", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isLocale", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "isLocale", 0);
    return cppan::encode_result(i18n::isLocale(arg0));
  });

  registry.add("resolveLocale", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("resolveLocale", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "resolveLocale", 0);
    return cppan::encode_result(i18n::resolveLocale(arg0));
  });

  registry.add("currentLocale", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("currentLocale", args.size(), 0, 0);
    return cppan::encode_result(i18n::currentLocale());
  });

  registry.add("setLocale", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("setLocale", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "setLocale", 0);
    return cppan::encode_result(i18n::setLocale(arg0));
  });

  registry.add("messages", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("messages", args.size(), 0, 0);
    return cppan::encode_result(i18n::messages());
  });

  registry.add("panelName", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("panelName", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "panelName", 0);
    return cppan::encode_result(i18n::panelName(arg0));
  });

  registry.add("sectionTitle", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("sectionTitle", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "sectionTitle", 0);
    return cppan::encode_result(i18n::sectionTitle(arg0));
  });

}
