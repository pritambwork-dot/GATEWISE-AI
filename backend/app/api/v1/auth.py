from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status, Header, Request
from sqlalchemy.orm import Session
from typing import Optional
from ...core.database import get_db
from ...models.entities import User, AuditLog
from ...schemas.auth import (
    LoginRequest, TokenResponse, UserProfileSchema,
    RefreshTokenRequest, RevokeSessionRequest
)
from ...services.auth_service import (
    authenticate_user, create_user_session, rotate_refresh_token,
    revoke_session, build_user_profile
)
from ...security.permissions import get_current_user

router = APIRouter(prefix="/auth", tags=["Authentication"])

@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    client_ip = request.client.host if request.client else "127.0.0.1"
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        client_ip = forwarded.split(",")[0].strip()

    raw_ua = request.headers.get("user-agent", "Web Browser")
    if "Android" in raw_ua or "Mobile" in raw_ua:
        device_label = "GATEWISE Guard Mobile"
    elif "Chrome" in raw_ua or "Safari" in raw_ua or "Firefox" in raw_ua or "Edge" in raw_ua:
        device_label = "GATEWISE Admin Desktop"
    else:
        device_label = raw_ua[:50]

    user = authenticate_user(db, payload.employee_id, payload.password)
    if not user:
        fail_audit = AuditLog(
            action="AUTH_LOGIN_FAILED",
            actor_id=None,
            actor_email=payload.employee_id,
            resource_type="SESSION",
            result="FAILURE",
            ip_address=client_ip,
            timestamp=datetime.now(timezone.utc),
            details={
                "employee_id": payload.employee_id,
                "attempted_id": payload.employee_id,
                "user_type": "Unknown",
                "device_info": device_label,
                "reason": "Invalid credentials",
                "login_time": datetime.now(timezone.utc).isoformat()
            }
        )
        db.add(fail_audit)
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Employee ID or security credentials."
        )

    access_token, refresh_token = create_user_session(db, user, device_info=device_label, ip_address=client_ip)
    profile = build_user_profile(db, user)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        token_type="bearer",
        user=profile
    )

@router.post("/refresh", response_model=TokenResponse)
def refresh_token(payload: RefreshTokenRequest, db: Session = Depends(get_db)):
    result = rotate_refresh_token(db, payload.refresh_token)
    if not result:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token is invalid, expired, or has been revoked."
        )
    
    new_access_token, new_refresh_token, user = result
    profile = build_user_profile(db, user)
    return TokenResponse(
        access_token=new_access_token,
        refresh_token=new_refresh_token,
        token_type="bearer",
        user=profile
    )

@router.post("/logout")
def logout(payload: RevokeSessionRequest, db: Session = Depends(get_db)):
    revoked = revoke_session(db, payload.refresh_token)
    return {"status": "SUCCESS", "message": "Session successfully revoked." if revoked else "Session already inactive."}

@router.get("/me", response_model=UserProfileSchema)
def get_current_user_profile(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    return build_user_profile(db, current_user)
