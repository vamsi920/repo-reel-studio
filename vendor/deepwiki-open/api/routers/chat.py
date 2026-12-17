from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from fastapi.websockets import WebSocketState

import json

from api.logger import get_logger
from api.repo_access import require_repository
from api.sign_in import require_person
from api.usage import start_usage_meter
from api.schemas import ChatCompletionRequest
from api.services.research import RepoNotIndexedError, research_chat

logger = get_logger(__name__)


router = APIRouter(tags=["chat"], dependencies=[Depends(require_person)])


async def _send_if_connect(websocket: WebSocket, msg: str):
    if websocket.application_state == WebSocketState.CONNECTED:
        await websocket.send_text(msg)


@router.websocket("/ws/chat")
async def handle_websocket_chat(websocket: WebSocket):
    """
    Handle WebSocket connection for chat completions.
    This replaces the HTTP streaming endpoint with a WebSocket connection.
    """
    await websocket.accept()
    try:
        request = ChatCompletionRequest(**await websocket.receive_json())
        if not request.messages or len(request.messages) == 0:
            await websocket.send_text("Error: No messages provided")
            return

        last_message = request.messages[-1]
        if last_message.role != "user":
            await websocket.send_text("Error: Last message must be from the user")
            return

        await require_repository(request.repo_url, request.type, request.token)
        async for chunk in await research_chat(request):
            await websocket.send_text(chunk)

    except WebSocketDisconnect:
        logger.info("WebSocket disconnected")
    except HTTPException as e:
        await _send_if_connect(websocket, f"Error: {e.detail}")
    except RepoNotIndexedError as e:
        await _send_if_connect(websocket, str(e))
    except ValueError as e:
        if "No valid documents with embeddings found" in str(e):
            txt_message = "Error: No valid document embeddings found. This may be due to embedding size inconsistencies or API errors during document processing. Please try again or check your repository content."
        else:
            txt_message = f"Error preparing retriever: {str(e)}"
        try:
            await _send_if_connect(websocket, txt_message)
        except Exception:
            pass
    except Exception as e:
        # Check for specific embedding-related errors
        if "All embeddings should be of the same size" in str(e):
            txt_message = "Error: Inconsistent embedding sizes detected. Some documents may have failed to embed properly. Please try again."
        else:
            txt_message = f"Error preparing retriever: {str(e)}"
        try:
            await _send_if_connect(websocket, txt_message)
        except Exception:
            pass
    finally:
        if websocket.application_state == WebSocketState.CONNECTED:
            await websocket.close()


@router.post("/chat/completions/stream")
async def chat_completions_stream(request: ChatCompletionRequest):
    """Stream a chat completion response from the resolved model provider"""  # Validate request
    if not request.messages or len(request.messages) == 0:
        raise HTTPException(status_code=400, detail="No messages provided")

    last_message = request.messages[-1]
    if last_message.role != "user":
        raise HTTPException(
            status_code=400, detail="Last message must be from the user"
        )

    await require_repository(request.repo_url, request.type, request.token)

    meter = start_usage_meter()
    try:
        async_respond = _log_usage_when_done(await research_chat(request=request), meter)

    except RepoNotIndexedError as e:
        raise HTTPException(status_code=425, detail=str(e))
    except ValueError as e:
        if "No valid documents with embeddings found" in str(e):
            raise HTTPException(
                status_code=500,
                detail="No valid document embeddings found. This may be due to embedding size inconsistencies or API errors during document processing. Please try again or check your repository content.",
            )
        else:
            raise HTTPException(
                status_code=500, detail=f"Error preparing retriever: {str(e)}"
            )
    except Exception as e:
        if "All embeddings should be of the same size" in str(e):
            raise HTTPException(
                status_code=500,
                detail="Inconsistent embedding sizes detected. Some documents may have failed to embed properly. Please try again.",
            )
        else:
            raise HTTPException(
                status_code=500, detail=f"Error preparing retriever: {str(e)}"
            )

    try:
        return StreamingResponse(
            async_respond,
            media_type="text/event-stream",
        )

    except Exception as e_handler:
        error_msg = f"Error in streaming chat completion: {str(e_handler)}"
        logger.error(error_msg)
        raise HTTPException(status_code=500, detail=error_msg)


async def _log_usage_when_done(stream, meter):
    """Pass the stream through, then log the answer's measured LLM cost."""
    async for chunk in stream:
        yield chunk
    logger.info("chat usage %s", json.dumps(meter.to_dict()))
