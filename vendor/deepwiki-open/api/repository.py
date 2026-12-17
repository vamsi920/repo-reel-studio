import hashlib
import os
import subprocess
from functools import wraps
from collections.abc import Callable
from urllib.parse import quote, urlparse, urlunparse

from git import Repo as GitRepo, GIT_OK, GitCommandError

from api.logger import get_logger
from api.utils import deepwiki_root

logger = get_logger(__name__)


CLONE_REPO_ROOT = os.path.join(deepwiki_root(), "repo")


def _exception_cleanup(func: Callable) -> Callable:
    @wraps(func)
    def wrapper(*args, **kwargs):
        try:
            return func(*args, **kwargs)
        except (subprocess.CalledProcessError, GitCommandError) as e:
            err_msg: str | bytes = e.stderr
            if isinstance(err_msg, bytes):
                err_msg = err_msg.decode("utf-8")
            token = kwargs.get("access_token", None)
            if token:
                token_mask = "***TOKEN***"
                err_msg = err_msg.replace(token, token_mask)
                encoded_token = quote(token, safe="")
                err_msg = err_msg.replace(encoded_token, token_mask)
            raise ValueError(err_msg)

    return wrapper


@_exception_cleanup
def _clone_from_gitlab(
    remote_url: str,
    local_path: str,
    *,
    access_token: str | None = None,
    **kwargs,
) -> GitRepo:
    if access_token:
        parsed = urlparse(remote_url)
        access_token = quote(access_token, safe="")

        remote_url = urlunparse(
            (
                parsed.scheme,
                f"oauth2:{access_token}@{parsed.netloc}",
                parsed.path,
                "",
                "",
                "",
            )
        )
    return GitRepo.clone_from(url=remote_url, to_path=local_path, **kwargs)


@_exception_cleanup
def _clone_from_github(
    remote_url: str,
    local_path: str,
    *,
    access_token: str | None = None,
    **kwargs,
) -> GitRepo:
    if access_token:
        parsed = urlparse(remote_url)

        remote_url = urlunparse(
            (
                parsed.scheme,
                f"{access_token}@{parsed.netloc}",
                parsed.path,
                "",
                "",
                "",
            )
        )
    return GitRepo.clone_from(url=remote_url, to_path=local_path, **kwargs)


@_exception_cleanup
def _clone_from_bitbucket(
    remote_url: str,
    local_path: str,
    *,
    access_token: str | None = None,
    **kwargs,
) -> GitRepo:
    if access_token:
        parsed = urlparse(remote_url)
        # Bitbucket has two token formats with different auth schemes:
        #   - HTTP access tokens (prefix "ATCTT") use x-bitbucket-api-token-auth
        #   - App passwords (deprecated, EOL June 2026) use x-token-auth
        # Detect by token prefix so existing app password users keep working.
        auth_scheme = (
            "x-bitbucket-api-token-auth"
            if access_token.startswith("ATCTT")
            else "x-token-auth"
        )
        access_token = quote(access_token, safe="")

        remote_url = urlunparse(
            (
                parsed.scheme,
                f"{auth_scheme}:{access_token}@{parsed.netloc}",
                parsed.path,
                "",
                "",
                "",
            )
        )
    return GitRepo.clone_from(url=remote_url, to_path=local_path, **kwargs)


def local_folders_allowed() -> bool:
    """Whether a caller may name a folder of this machine as a repository.

    Off unless asked for: on a server it hands out every file the process can
    read, its own environment included.
    """
    return os.environ.get("DEEPWIKI_ALLOW_LOCAL_REPOS") == "1"


def _path_is_url(path: str) -> bool:
    """Check if the given path is a URL, or local path string.

    Parameters
    ----------
    path: str
        The path to be checked

    Returns
    -------
    bool. True if is a URL, False otherwise
    """
    try:
        result = urlparse(path)
        return result.scheme in {"http", "https", "ftp"} and bool(result.netloc)
    except Exception:
        return False


class Repo:
    def __init__(
        self,
        repo_url: str,
        repo_type: str | None,
        root_path: str = CLONE_REPO_ROOT,
        access_token: str | None = None,
    ):
        """

        Parameters
        ----------
        repo_url
        repo_type
        root_path
        access_token : str, optional
            The access token to use when cloning repository from a private git service.
        """
        self.repo_url = repo_url
        self.repo_type = repo_type
        if self.is_local and not local_folders_allowed():
            raise ValueError("Folders on this server cannot be opened as a repository")
        if not self.is_local and self.name in {"", ".", ".."}:
            # The name becomes the clone's folder; these would leave the root.
            raise ValueError("That address does not name a repository")

        os.makedirs(root_path, exist_ok=True)
        self.root_path = root_path
        self.access_token = access_token

    @property
    def name(self):
        return self._extract_repo_name(self.repo_url, repo_type=self.repo_type)

    @property
    def is_local(self) -> bool:
        return not _path_is_url(self.repo_url)

    @staticmethod
    def _extract_repo_name(repo_url: str, repo_type: str | None) -> str:
        if _path_is_url(repo_url):
            url_parts = repo_url.rstrip("/").split("/")
            if repo_type in ["github", "gitlab", "bitbucket"] and len(url_parts) >= 5:
                # GitHub URL format: https://github.com/owner/repo
                # GitLab URL format: https://gitlab.com/owner/repo or https://gitlab.com/group/subgroup/repo
                # Bitbucket URL format: https://bitbucket.org/owner/repo
                # Escaped, or octo_corp/x and octo/corp_x would share a folder.
                owner = url_parts[-2].replace("_", "%5F")
                repo = url_parts[-1].replace(".git", "")
                repo_name = f"{owner}_{repo}"
            else:
                repo_name = url_parts[-1].replace(".git", "")
        else:
            # A local repository. The basename alone is not unique: every
            # agent-server workspace defaults to ".../project", so distinct
            # repos would share one embedding index. Suffix a hash of the
            # absolute path to keep their indexes apart.
            abs_path = os.path.abspath(repo_url.rstrip("/"))
            digest = hashlib.sha1(abs_path.encode("utf-8")).hexdigest()[:10]
            repo_name = f"{os.path.basename(abs_path)}_{digest}"
        return repo_name

    def download(self, force: bool = False) -> None:
        if force or (not self.downloaded and not self.is_local):
            os.makedirs(self.save_path, exist_ok=True)

            if not GIT_OK:
                raise RuntimeError("Missing `git` in current environment")

            kwargs = {
                "remote_url": self.repo_url,
                "local_path": self.save_path,
                "access_token": self.access_token,
                "multi_options": ["--depth=1", "--single-branch"],
            }

            if self.repo_type == "github":
                _clone_from_github(**kwargs)

            elif self.repo_type == "gitlab":
                _clone_from_gitlab(**kwargs)

            elif self.repo_type == "bitbucket":
                _clone_from_bitbucket(**kwargs)
            else:
                raise NotImplementedError(f"Unknown repo type: {self.repo_type}")

            logger.info("Repository %s cloned successfully", self.name)

    def checkout_commit(self, commit_sha: str) -> bool:
        """Pin a cloned (non-local) repo's working tree to ``commit_sha``.

        Clones are shallow and track the default branch, so without this a
        generation scoped to an older commit would silently read HEAD.
        Returns True when the working tree moved to a different commit, so
        the caller can drop an embedding index built from the old one.
        """
        if self.is_local:
            return False
        git_repo = GitRepo(self.save_path)
        if git_repo.head.commit.hexsha.startswith(commit_sha):
            return False
        git_repo.git.fetch("--depth=1", "origin", commit_sha)
        git_repo.git.checkout("--detach", "FETCH_HEAD")
        logger.info("Pinned %s to commit %s", self.name, commit_sha)
        return True

    @property
    def save_path(self) -> str:
        if self.is_local:
            return self.repo_url
        return os.path.join(self.root_path, self.name)

    @property
    def downloaded(self) -> bool:
        return os.path.exists(self.save_path) and bool(os.listdir(self.save_path))

    def __repr__(self) -> str:
        return f"{self.repo_type}: {self.name}"
