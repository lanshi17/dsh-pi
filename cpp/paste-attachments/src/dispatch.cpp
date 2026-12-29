// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import paste_attachments;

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
  registry.add("pasteLineCount", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("pasteLineCount", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "pasteLineCount", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "pasteLineCount", 1);
    return cppan::encode_result(paste_attachments::pasteLineCount(arg0, arg1));
  });

  registry.add("shouldCollapsePaste", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("shouldCollapsePaste", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "shouldCollapsePaste", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "shouldCollapsePaste", 1);
    return cppan::encode_result(paste_attachments::shouldCollapsePaste(arg0, arg1));
  });

  registry.add("pasteLinesMeta", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("pasteLinesMeta", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "pasteLinesMeta", 0);
    return cppan::encode_result(paste_attachments::pasteLinesMeta(arg0));
  });

  registry.add("imagePasteMeta", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("imagePasteMeta", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "imagePasteMeta", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "imagePasteMeta", 1);
    const auto arg2 = cppan::decode<double>(args.at(2), "imagePasteMeta", 2);
    return cppan::encode_result(paste_attachments::imagePasteMeta(arg0, arg1, arg2));
  });

  registry.add("referencesAttachments", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("referencesAttachments", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "referencesAttachments", 0);
    return cppan::encode_result(paste_attachments::referencesAttachments(arg0));
  });

  registry.add("pasteAttachmentContext", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("pasteAttachmentContext", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "pasteAttachmentContext", 0);
    return cppan::encode_result(paste_attachments::pasteAttachmentContext(arg0));
  });

  registry.add("decodeMacClipboardHex", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("decodeMacClipboardHex", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "decodeMacClipboardHex", 0);
    return cppan::encode_result(paste_attachments::decodeMacClipboardHex(arg0));
  });

  registry.add("decodePowerShellImage", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("decodePowerShellImage", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "decodePowerShellImage", 0);
    return cppan::encode_result(paste_attachments::decodePowerShellImage(arg0));
  });

  registry.add("pastedImagePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("pastedImagePath", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "pastedImagePath", 0);
    return cppan::encode_result(paste_attachments::pastedImagePath(arg0));
  });

}
