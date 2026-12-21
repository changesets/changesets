import { stripVTControlCharacters } from "node:util";

function normalizeOtpPrompts(message: string) {
  return (
    message
      // Yarn redraws the completed prompt on the same terminal line.
      .replace(
        /^[?√] One-time password:[^\n]*?(?=(➤ YN)|$)/gm,
        (_match, continuedOutput: string | undefined) =>
          `? One-time password: [prompt]${continuedOutput ? "\n\n" : ""}`,
      )
      // pnpm redraws the prompt after every entered digit.
      .replace(
        /Enter OTP:[^\n]*?(?:\?|✔) This operation requires a one-time password\.(?:\n|(?=Enter OTP:))/g,
        "",
      )
      // ConPTY may materialize pnpm's cleared prompt rows as blank lines.
      .replace(/\n+(?=\? This operation requires a one-time password\.)/g, "\n")
      .replace(/(✅ Published package[^\n]*)\n+(?=│)/g, "$1\n")
      // ConPTY may erase npm's echoed digits entirely before the captured redraw.
      // This E2E always submits the same fixed OTP.
      .replace(
        /Enter OTP:(?:[ \t]*\n)+(?=\+ \S+@\S+)/g,
        "Enter OTP: 654321\n\n",
      )
      // npm may render the prompt and entered code on separate terminal lines.
      .replace(/Enter OTP:(?:\n[ \t]*)+(\d{6})/g, "Enter OTP: $1")
      // npm 10 may concatenate the following publish result onto the prompt.
      .replace(/(Enter OTP: \d{6})(?=\+ )/g, "$1\n\n")
      // A PTY may omit the line break between the echoed code and the package
      // manager's output. Ensure any result starts on its own line.
      .replace(/(Enter OTP: \d{6})(?=[^\d\s])/g, "$1\n")
      // pnpm 12 may leave duplicate completed prompts after VT stripping.
      .replace(
        /((?:\? )?This operation requires a one-time password\.\nEnter OTP: \d{6}\n)(?:\1)+/g,
        "$1",
      )
  );
}

export function sanitizePublishLog(message: unknown, registryUrl: string) {
  const output = stripVTControlCharacters(
    String(message)
      .replace(
        // Strip OSC sequences first because stripVTControlCharacters removes
        // their introducer but leaves the title and terminator behind.
        // oxlint-disable-next-line no-control-regex
        /\u001B\](?:[^\u0007\u001B]|\u001B(?!\\))*(?:\u0007|\u001B\\)/g,
        "",
      )
      .replace(
        // Drop transient terminal content that is erased by the next redraw.
        // oxlint-disable-next-line no-control-regex
        /(^|\u001B\[1G\u001B\[0[JK])[^\r\n]*(?=\u001B\[1G\u001B\[0[JK])/gm,
        "$1",
      ),
  )
    // Windows PTYs may duplicate the carriage return in CRLF.
    .replace(/\r+\n/g, "\n")
    // Standalone carriage returns redraw the current line rather than adding
    // a new one. Removing them lets the redraw normalizers below collapse
    // the concatenated terminal states.
    .replaceAll("\r", "")
    // npm's Windows spinner frames may survive and accumulate across ConPTY redraws.
    .replace(
      /^(?:(?!\n)(?:\p{Cc}|[\\|/-]))+(?=(?:npm notice|This operation requires a one-time password\.|│))/gmu,
      "",
    )
    // Normalize npm's success line as a whole because its redraw prefix can
    // contain arbitrary interleaved spinner and cursor-control sequences.
    .replace(/^[^\n]*(\+ \S+@\S+)$/gm, "$1")
    .replace(/^npm notice 📦[ \t]+/gm, "npm notice package: ")
    .replace(/changeset v\S+/g, "changeset v[version]")
    .replace(/(➤ YN0000: Done in )\d+s \d+ms/g, "$1[duration]")
    .replace(/^[A-Za-z]:\\(?:[^\\\r\n]+\\)*cmd\.exe \/d \/s \/c /gim, "sh -c ")
    .replace(
      /logs can be found here: .*?\.log/g,
      "logs can be found here: [yarn-prepack-log]",
    )
    .replace(
      /(?:[A-Za-z]:)?(?:[\\/][^\\/\r\n]+)*[\\/]fs-fixture-[^\\/\r\n]+[\\/]packages[\\/]pkg-a/g,
      "[fixture-dir]/packages/pkg-a",
    )
    .replace(/^npm notice shasum: .+$/gm, "npm notice shasum: [shasum]")
    .replace(
      /^npm notice integrity: .+$/gm,
      "npm notice integrity: [integrity]",
    );

  return normalizeOtpPrompts(output)
    .replaceAll(
      /(?:^[◒◐◓◑•oO0] {2}Creating git tag\.*\n)+(?=^[◇o] {2}Created git tag\.$)/gm,
      "",
    )
    .replaceAll(/^o {2}Created git tag\.$/gm, "◇  Created git tag.")
    .replaceAll(
      /[◒◐◓◑•oO0] {2}(?:(?:━|=)+ )?(Publishing packages|Creating git tags)(?: \(\d+\/\d+\)|\.*)(?:(?:\n[ \t]*)*[◒◐◓◑•oO0] {2}(?:(?:━|=)+ )?\1(?: \(\d+\/\d+\)|\.*))*/g,
      (_match, message: string) => `◒  ${message}`,
    )
    .replaceAll(
      /(?:◒ {2}Publishing packages(?:\n[ \t]*)*)+[◇o] {2}([^\n]*requires 2FA verification to publish\.\.\.)(?:\n[ \t]*)*/g,
      "◒  Publishing packages◇  $1\n",
    )
    .replaceAll(
      /(?:◒ {2}Publishing packages(?:\n[ \t]*)*)*(?:[◇o] {2}(Successfully published:)|[▲x] {2}(Failed to publish))/g,
      (_match, success: string | undefined, failure: string | undefined) =>
        `◒  Publishing packages${success ? `◇  ${success}` : `▲  ${failure}`}`,
    )
    .replaceAll(
      /(?:◒ {2}Creating git tags(?:\n[ \t]*)*)*[◇o] {2}(Created git tags[:.])/g,
      "◒  Creating git tags◇  $1",
    )
    .replace(/(Created git tags\.)\n+$/, "$1\n")
    .replace(/(\n- [^\n]+)\n+$/, "$1\n")
    .replaceAll(new URL(registryUrl).origin, "[registry-url]")
    .replaceAll(/\/-\/auth\/cli\/[^\s"]+/g, "/-/auth/cli/[uuid]")
    .replaceAll(/\/-\/v1\/done\?authId=[^\s"]+/g, "/-/v1/done?authId=[uuid]");
}
