export function copyToClipboard(
  text: string,
  onSuccess: () => void,
  onFailure: () => void,
): void {
  function legacyCopy() {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
    document.body.appendChild(textarea);
    textarea.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    document.body.removeChild(textarea);
    if (copied) onSuccess();
    else onFailure();
  }

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(onSuccess).catch(legacyCopy);
  } else {
    legacyCopy();
  }
}
