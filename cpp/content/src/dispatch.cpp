// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import content;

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
  registry.add("contentText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("contentText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "contentText", 0);
    return cppan::encode_result(content::contentText(arg0));
  });

  registry.add("isAttachmentContextText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isAttachmentContextText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isAttachmentContextText", 0);
    return cppan::encode_result(content::isAttachmentContextText(arg0));
  });

  registry.add("withoutAttachmentContext", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("withoutAttachmentContext", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "withoutAttachmentContext", 0);
    return cppan::encode_result(content::withoutAttachmentContext(arg0));
  });

  registry.add("transcriptUserText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("transcriptUserText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "transcriptUserText", 0);
    return cppan::encode_result(content::transcriptUserText(arg0));
  });

  registry.add("assistantText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("assistantText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "assistantText", 0);
    return cppan::encode_result(content::assistantText(arg0));
  });

  registry.add("parseArguments", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseArguments", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseArguments", 0);
    return cppan::encode_result(content::parseArguments(arg0));
  });

}
