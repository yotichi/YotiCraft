"""Plantilla mínima de servidor."""


def register(api):
    @api.get("hello")
    def hello():
        return {"ok": True, "addon": "mi-addon"}
