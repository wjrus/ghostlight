#!/bin/sh
# Build only the EPIC5 interpreter and stock scripts in a throwaway build stage.
set -eu

if [ "$#" -ne 2 ]; then
    printf 'Usage: %s EPIC_ARCHIVE INSTALL_PREFIX\n' "$0" >&2
    exit 2
fi
archive=$1
prefix=$2
# EPIC5's generated makefiles interpolate the prefix into shell commands.
case "$prefix" in
    *[!a-zA-Z0-9_./-]*|/|*/../*|*/..) printf 'Unsupported install prefix\n' >&2; exit 2 ;;
    /*) ;;
    *) printf 'An absolute install prefix is required\n' >&2; exit 2 ;;
esac

engine=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM
cp -- "$archive" "$work/epic5.tar.xz"
cd "$work"
printf '%s  epic5.tar.xz\n' '63a411215c14040b65b5d728aff10f7523d55e170f6298fb01e1cf958d79d326' | sha256sum -c -
tar -xJf epic5.tar.xz
cd epic5-3.0.3
SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-$(stat -c %Y source/irc.c)}
export SOURCE_DATE_EPOCH
# The checked-in patch omits trailing whitespace in upstream removed lines.
patch --batch --fuzz=0 --ignore-whitespace -p1 < "$engine/epic5.patch"
cp "$engine/web.c" "$engine/member.c" source/
cp "$engine/web.h" include/
CFLAGS="-O2 -fstack-protector-strong -fstack-clash-protection -D_FORTIFY_SOURCE=3" \
LDFLAGS="-Wl,-z,relro,-z,now" \
./configure --prefix="$prefix" --without-wserv --without-libarchive \
    --without-perl --without-python --without-ruby
make -j4 epic5
install -D -m 0755 -s source/epic5 "$prefix/bin/epic5"
install -d "$prefix/share/epic5/script"
install -m 0644 script/* "$prefix/share/epic5/script/"
install -m 0644 COPYRIGHT "$prefix/share/epic5/"
# Preserve all embedded notices, including those in cJSON, glob and compat.
install -D -m 0644 "$work/epic5.tar.xz" "$prefix/share/doc/epic5/epic5-3.0.3.tar.xz"
