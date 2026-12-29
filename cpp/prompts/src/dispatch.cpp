// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import prompts;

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
  registry.add("promptOverlayDirs", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("promptOverlayDirs", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "promptOverlayDirs", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "promptOverlayDirs", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "promptOverlayDirs", 2);
    return cppan::encode_result(prompts::promptOverlayDirs(arg0, arg1, arg2));
  });

  registry.add("setPromptOverlayDirs", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("setPromptOverlayDirs", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "setPromptOverlayDirs", 0);
    return cppan::encode_result(prompts::setPromptOverlayDirs(arg0));
  });

  registry.add("resolvePromptAsset", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("resolvePromptAsset", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "resolvePromptAsset", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "resolvePromptAsset", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "resolvePromptAsset", 2);
    return cppan::encode_result(prompts::resolvePromptAsset(arg0, arg1, arg2));
  });

  registry.add("loadPrompt", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("loadPrompt", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "loadPrompt", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "loadPrompt", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "loadPrompt", 2);
    return cppan::encode_result(prompts::loadPrompt(arg0, arg1, arg2));
  });

  registry.add("renderPrompt", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("renderPrompt", args.size(), 4, 4);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "renderPrompt", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "renderPrompt", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "renderPrompt", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "renderPrompt", 3);
    return cppan::encode_result(prompts::renderPrompt(arg0, arg1, arg2, arg3));
  });

  registry.add("listBuiltinPromptNames", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("listBuiltinPromptNames", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "listBuiltinPromptNames", 0);
    return cppan::encode_result(prompts::listBuiltinPromptNames(arg0));
  });

}
