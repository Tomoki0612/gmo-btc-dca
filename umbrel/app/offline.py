"""The trial image deliberately omits the GMO client and every exchange endpoint."""


class Exchange:
    def __init__(self, credentials=None):
        if credentials is not None:
            raise RuntimeError("試算専用イメージに取引所の鍵は使用できません")


def quantity(*args):
    raise RuntimeError("試算専用イメージでは注文できません")
