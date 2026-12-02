from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session
from sqlalchemy import or_
from typing import List, Optional
from datetime import datetime, timezone, timedelta
from ...core.database import get_db
from ...models.entities import AuditLog, User
from ...security.permissions import require_roles, GatewiseRole

router = APIRouter(prefix="/audit", tags=["Audit Ledger"])

@router.get("/logs")
def get_audit_logs(
    action: Optional[str] = None,
    resource_type: Optional[str] = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    admin: User = Depends(require_roles([GatewiseRole.ADMIN, GatewiseRole.SUPER_ADMIN])),
    db: Session = Depends(get_db)
):
    """Admin-only: Retrieves immutable system audit records."""
    query = db.query(AuditLog)
    if action:
        query = query.filter(AuditLog.action == action)
    if resource_type:
        query = query.filter(AuditLog.resource_type == resource_type)

    total = query.count()
    logs = query.order_by(AuditLog.timestamp.desc()).offset(offset).limit(limit).all()

    return {
        "total": total,
        "offset": offset,
        "limit": limit,
        "items": [
            {
                "id": l.id,
                "action": l.action,
                "actor_id": l.actor_id,
                "actor_email": l.actor_email or "system@iimsambalpur.ac.in",
                "resource_type": l.resource_type,
                "resource_id": l.resource_id,
                "result": l.result,
                "timestamp": l.timestamp.isoformat() if l.timestamp else None,
                "details": l.details
            }
            for l in logs
        ]
    }

@router.get("/logins")
def get_login_audit_logs(
    role: Optional[str] = Query(None, description="Filter by role: ALL, SUPER_ADMIN, ADMIN, SECURITY_GUARD"),
    status: Optional[str] = Query(None, description="Filter by status: ALL, SUCCESS, FAILURE"),
    q: Optional[str] = Query(None, description="Search by name, employee ID, email, or IP"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    admin: User = Depends(require_roles([GatewiseRole.ADMIN, GatewiseRole.SUPER_ADMIN])),
    db: Session = Depends(get_db)
):
    """
    Super Admin & Institutional Admin endpoint:
    Returns chronological login access records detailing who logged in at what time,
    covering security guards, administrators, and super administrators.
    """
    base_query = db.query(AuditLog).filter(
        AuditLog.action.in_(["AUTH_LOGIN_SUCCESS", "AUTH_LOGIN_FAILED"])
    )

    if status and status.upper() != "ALL":
        base_query = base_query.filter(AuditLog.result == status.upper())

    all_login_logs = base_query.order_by(AuditLog.timestamp.desc()).all()

    # Preload user lookup cache for rapid resolution
    user_ids = [l.actor_id for l in all_login_logs if l.actor_id]
    users_by_id = {}
    if user_ids:
        users = db.query(User).filter(User.id.in_(user_ids)).all()
        users_by_id = {u.id: u for u in users}

    enriched = []
    total_guards = 0
    total_admins = 0
    total_super_admins = 0
    total_failed = 0

    for l in all_login_logs:
        details = l.details or {}
        actor_user = users_by_id.get(l.actor_id) if l.actor_id else None

        emp_id = details.get("employee_id") or (actor_user.employee_id if actor_user else l.actor_email) or "Unknown"
        actor_name = details.get("full_name") or (actor_user.full_name if actor_user else emp_id)
        actor_role = details.get("role") or (actor_user.role if actor_user else "UNKNOWN")

        if actor_role == "SUPER_ADMIN":
            user_type = "Super Admin"
            total_super_admins += 1
        elif actor_role == "SECURITY_GUARD":
            user_type = "Guard"
            total_guards += 1
        elif actor_role == "ADMIN":
            user_type = "Admin"
            total_admins += 1
        else:
            user_type = details.get("user_type", "Unknown")

        if l.result != "SUCCESS":
            total_failed += 1

        record = {
            "id": l.id,
            "timestamp": l.timestamp.isoformat() if l.timestamp else None,
            "action": l.action,
            "result": l.result,
            "actor_id": l.actor_id,
            "actor_name": actor_name,
            "actor_email": l.actor_email or (actor_user.email if actor_user else None),
            "employee_id": emp_id,
            "role": actor_role,
            "user_type": user_type,
            "ip_address": l.ip_address or "127.0.0.1",
            "device_info": details.get("device_info", "Web Portal"),
            "details": details
        }

        # Apply in-memory filtering for role and search query
        if role and role.upper() != "ALL":
            target_role = role.upper()
            if target_role == "GUARD":
                target_role = "SECURITY_GUARD"
            if actor_role != target_role:
                continue

        if q and q.strip():
            query_lower = q.strip().lower()
            match = (
                query_lower in actor_name.lower() or
                query_lower in emp_id.lower() or
                (l.actor_email and query_lower in l.actor_email.lower()) or
                (l.ip_address and query_lower in l.ip_address.lower())
            )
            if not match:
                continue

        enriched.append(record)

    paged_items = enriched[offset : offset + limit]

    return {
        "total": len(enriched),
        "offset": offset,
        "limit": limit,
        "summary": {
            "total_logins_recorded": len(all_login_logs),
            "guard_logins": total_guards,
            "admin_logins": total_admins,
            "super_admin_logins": total_super_admins,
            "failed_attempts": total_failed,
        },
        "items": paged_items
    }
