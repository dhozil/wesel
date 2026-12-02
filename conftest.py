import gltest.direct.loader as _loader

_orig_inject = _loader._inject_message_to_fd0


def _inject_message(vm):
    try:
        _orig_inject(vm)
    except PermissionError:
        # Windows cannot unlink the temp file while fd 0 still references it.
        # The duplicated descriptor is valid; leaving the file behind is harmless.
        pass


_loader._inject_message_to_fd0 = _inject_message