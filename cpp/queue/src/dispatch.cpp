// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import queue;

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
  registry.add("editableQueueText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("editableQueueText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "editableQueueText", 0);
    return cppan::encode_result(queue::editableQueueText(arg0));
  });

  registry.add("recalledQueueDraft", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("recalledQueueDraft", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "recalledQueueDraft", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "recalledQueueDraft", 1);
    return cppan::encode_result(queue::recalledQueueDraft(arg0, arg1));
  });

  registry.add("queuedPreviewText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("queuedPreviewText", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "queuedPreviewText", 0);
    const auto arg1 = cppan::decode<std::optional<double>>(args.at(1), "queuedPreviewText", 1);
    return cppan::encode_result(queue::queuedPreviewText(arg0, arg1));
  });

  registry.add("queuedUserMessages", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("queuedUserMessages", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "queuedUserMessages", 0);
    return cppan::encode_result(queue::queuedUserMessages(arg0));
  });

  registry.add("lastQueuedUserMessage", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("lastQueuedUserMessage", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "lastQueuedUserMessage", 0);
    return cppan::encode_result(queue::lastQueuedUserMessage(arg0));
  });

  registry.add("recalledExtraBlocks", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("recalledExtraBlocks", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "recalledExtraBlocks", 0);
    return cppan::encode_result(queue::recalledExtraBlocks(arg0));
  });

  registry.add("queuedAttachmentIds", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("queuedAttachmentIds", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "queuedAttachmentIds", 0);
    return cppan::encode_result(queue::queuedAttachmentIds(arg0));
  });

  registry.add("recalledMarkerKinds", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("recalledMarkerKinds", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "recalledMarkerKinds", 0);
    return cppan::encode_result(queue::recalledMarkerKinds(arg0));
  });

  registry.add("mergeRecalledBlocks", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("mergeRecalledBlocks", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "mergeRecalledBlocks", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "mergeRecalledBlocks", 1);
    return cppan::encode_result(queue::mergeRecalledBlocks(arg0, arg1));
  });

}
