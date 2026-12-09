from app.transcriber import clean_transcript


def test_clean_transcript_strips_whitespace():
    assert clean_transcript("  olá mundo \n") == "olá mundo"


def test_clean_transcript_drops_known_hallucinations_case_insensitive():
    for t in ["Legendas pela comunidade Amara.org", "obrigado por assistir.",
              "Obrigado.", "Tchau!", "...", ""]:
        assert clean_transcript(t) == "", t


def test_clean_transcript_keeps_hallucination_phrase_inside_real_text():
    s = "O atendimento foi ótimo, obrigado."
    assert clean_transcript(s) == s
