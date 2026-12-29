// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import lsp;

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
  registry.add("lspConfigPath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("lspConfigPath", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "lspConfigPath", 0);
    return cppan::encode_result(lsp::lspConfigPath(arg0));
  });

  registry.add("parseLspConfig", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseLspConfig", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseLspConfig", 0);
    return cppan::encode_result(lsp::parseLspConfig(arg0));
  });

  registry.add("readLspConfig", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("readLspConfig", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readLspConfig", 0);
    return cppan::encode_result(lsp::readLspConfig(arg0));
  });

  registry.add("languageIdFor", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("languageIdFor", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "languageIdFor", 0);
    return cppan::encode_result(lsp::languageIdFor(arg0));
  });

  registry.add("formatHover", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatHover", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatHover", 0);
    return cppan::encode_result(lsp::formatHover(arg0));
  });

  registry.add("formatLocations", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatLocations", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatLocations", 0);
    return cppan::encode_result(lsp::formatLocations(arg0));
  });

  registry.add("formatDiagnostics", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatDiagnostics", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatDiagnostics", 0);
    return cppan::encode_result(lsp::formatDiagnostics(arg0));
  });

}
