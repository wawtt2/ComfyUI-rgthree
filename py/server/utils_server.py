import os
from aiohttp import web

from ..utils import sub_abspath

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
DIR_WEB = os.path.abspath(f'{THIS_DIR}/../../web/')

# Static JS modules are imported without a cache-busting query string by the browser. Without
# explicit no-cache headers, browsers may reuse an old cached module heuristically for a long time
# after an update, which can keep old (unprefixed) API URLs alive until a hard refresh.
NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  'Pragma': 'no-cache',
  'Expires': '0',
}


def _prefixed_api_path(path: str) -> str:
  """Returns `path` with `/api` inserted before `/rgthree/` when it is missing."""
  marker = '/rgthree/'
  if '/api/rgthree/' in path or marker not in path:
    return path
  return path.replace(marker, '/api/rgthree/', 1)


def get_param(request, param, default=None):
  """Gets a param from a request."""
  return request.rel_url.query[param] if param in request.rel_url.query else default


def is_param_falsy(request, param):
  """Determines if a param is explicitly 0 or false."""
  val = get_param(request, param)
  return val is not None and (val == "0" or val.upper() == "FALSE")


def is_param_truthy(request, param):
  """Determines if a param is explicitly 0 or false."""
  val = get_param(request, param)
  return val is not None and not is_param_falsy(request, param)


def set_default_page_resources(path, routes):
  """Sets up routes for handling static files under a path."""

  @routes.get(f'/rgthree/{path}/{{file}}')
  async def get_resource(request):
    """Returns a resource file."""
    filepath = request.match_info['file']
    abspath = sub_abspath(os.path.join(DIR_WEB, path), filepath)
    if abspath is None:
      return web.HTTPNotFound()
    return web.FileResponse(abspath, headers=NO_CACHE_HEADERS)

  @routes.get(f'/rgthree/{path}/{{subdir}}/{{file}}')
  async def get_resource_subdir(request):
    """Returns a resource file."""
    filepath = os.path.join(request.match_info['subdir'], request.match_info['file'])
    abspath = sub_abspath(os.path.join(DIR_WEB, path), filepath)
    if abspath is None:
      return web.HTTPNotFound()
    return web.FileResponse(abspath, headers=NO_CACHE_HEADERS)


def set_default_page_routes(path, routes):
  """ Sets default path handling for a hosted rgthree page. """

  @routes.get(f'/rgthree/{path}')
  async def get_path_redir(request):
    """ Redirects to the path adding a trailing slash (and the `/api` prefix). """
    raise web.HTTPFound(f'{_prefixed_api_path(request.path)}/')

  @routes.get(f'/rgthree/{path}/')
  async def get_path_index(request):
    """ Handles the page's index loading. """
    prefixed_path = _prefixed_api_path(request.path)
    if prefixed_path != request.path:
      raise web.HTTPFound(prefixed_path)
    html = ''
    with open(os.path.join(DIR_WEB, path, 'index.html'), 'r', encoding='UTF-8') as file:
      html = file.read()
    return web.Response(text=html, content_type='text/html', headers=NO_CACHE_HEADERS)

  set_default_page_resources(path, routes)
