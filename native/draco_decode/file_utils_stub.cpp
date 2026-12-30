// File I/O stubs: Draco buffer decoding never touches the filesystem.
#include <string>
#include <vector>
#include <cstdint>
namespace draco {
void SplitPath(const std::string &, std::string *f, std::string *n) { if (f) *f = ""; if (n) *n = ""; }
std::string ReplaceFileExtension(const std::string &f, const std::string &) { return f; }
std::string LowercaseFileExtension(const std::string &) { return ""; }
std::string LowercaseMimeTypeExtension(const std::string &) { return ""; }
std::string RemoveFileExtension(const std::string &f) { return f; }
std::string GetFullPath(const std::string &a, const std::string &) { return a; }
bool ReadFileToBuffer(const std::string &, std::vector<char> *) { return false; }
bool ReadFileToBuffer(const std::string &, std::vector<uint8_t> *) { return false; }
bool ReadFileToString(const std::string &, std::string *) { return false; }
bool WriteBufferToFile(const char *, size_t, const std::string &) { return false; }
bool WriteBufferToFile(const unsigned char *, size_t, const std::string &) { return false; }
bool WriteBufferToFile(const void *, size_t, const std::string &) { return false; }
size_t GetFileSize(const std::string &) { return 0; }
}
