// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import blobs;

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
  registry.add("isBlobRef", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isBlobRef", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "isBlobRef", 0);
    return cppan::encode_result(blobs::isBlobRef(arg0));
  });

  registry.add("writeBlobText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("writeBlobText", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "writeBlobText", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "writeBlobText", 1);
    return cppan::encode_result(blobs::writeBlobText(arg0, arg1));
  });

  registry.add("readBlobText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("readBlobText", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "readBlobText", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "readBlobText", 1);
    return cppan::encode_result(blobs::readBlobText(arg0, arg1));
  });

  registry.add("listBlobs", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("listBlobs", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "listBlobs", 0);
    return cppan::encode_result(blobs::listBlobs(arg0));
  });

  registry.add("blobStats", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("blobStats", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "blobStats", 0);
    return cppan::encode_result(blobs::blobStats(arg0));
  });

  registry.add("removeBlob", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("removeBlob", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "removeBlob", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "removeBlob", 1);
    return cppan::encode_result(blobs::removeBlob(arg0, arg1));
  });

  registry.add("externalizeJsonStrings", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("externalizeJsonStrings", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "externalizeJsonStrings", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "externalizeJsonStrings", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "externalizeJsonStrings", 2);
    return cppan::encode_result(blobs::externalizeJsonStrings(arg0, arg1, arg2));
  });

  registry.add("hydrateBlobRefs", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("hydrateBlobRefs", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "hydrateBlobRefs", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "hydrateBlobRefs", 1);
    return cppan::encode_result(blobs::hydrateBlobRefs(arg0, arg1));
  });

}
