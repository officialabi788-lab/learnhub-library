"""Deprecated standalone Telegram poller.

LearnHub uploads are now handled inside the existing Telegram bot polling loop
in officialabi788-lab/telegram-ai-responder. Do not run a second getUpdates
poller with the same BOT_TOKEN.
"""

def main():
    raise RuntimeError(
        "This standalone poller is retired. Use the LearnHub upload handler "
        "integrated into the existing telegram-ai-responder bot."
    )

if __name__ == "__main__":
    main()
