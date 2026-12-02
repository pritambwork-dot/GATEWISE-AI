import sys
import os
from datetime import datetime, timezone, timedelta

# Add backend to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from backend.app.core.database import SessionLocal
from backend.app.models.entities import User, AuditLog
from backend.app.security.passwords import get_password_hash

def seed_custom_accounts():
    db = SessionLocal()
    try:
        users_to_seed = [
            {
                "id": "user-super-pritam",
                "employee_id": "pritam",
                "email": "pritam@gatewise.ai",
                "full_name": "Pritam Biswas (Super Admin)",
                "role": "SUPER_ADMIN",
                "password": "123",
                "account_status": "ACTIVE",
                "mfa_enabled": False,
                "avatar_url": "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80"
            },
            {
                "id": "user-admin-arnav",
                "employee_id": "arnav",
                "email": "arnav@gatewise.ai",
                "full_name": "Arnav",
                "role": "ADMIN",
                "password": "123",
                "account_status": "ACTIVE",
                "mfa_enabled": False,
                "avatar_url": "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80"
            },
            {
                "id": "user-admin-arnavk",
                "employee_id": "arnavk",
                "email": "arnavk@gatewise.ai",
                "full_name": "Arnav K",
                "role": "ADMIN",
                "password": "123",
                "account_status": "ACTIVE",
                "mfa_enabled": False,
                "avatar_url": "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80"
            },
            {
                "id": "user-admin-shreyam",
                "employee_id": "shreyam",
                "email": "shreyam@gatewise.ai",
                "full_name": "Shreyam",
                "role": "ADMIN",
                "password": "123",
                "account_status": "ACTIVE",
                "mfa_enabled": False,
                "avatar_url": "https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=150&auto=format&fit=crop&q=80"
            },
            {
                "id": "user-admin-pratyush",
                "employee_id": "pratyush",
                "email": "pratyush@gatewise.ai",
                "full_name": "Pratyush",
                "role": "ADMIN",
                "password": "123",
                "account_status": "ACTIVE",
                "mfa_enabled": False,
                "avatar_url": "https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=150&auto=format&fit=crop&q=80"
            },
            {
                "id": "user-admin-divyansh",
                "employee_id": "divyansh",
                "email": "divyansh@gatewise.ai",
                "full_name": "Divyansh",
                "role": "ADMIN",
                "password": "123",
                "account_status": "ACTIVE",
                "mfa_enabled": False,
                "avatar_url": "https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=150&auto=format&fit=crop&q=80"
            }
        ]

        print("=== Seeding / Updating User Accounts ===")
        for u_data in users_to_seed:
            emp_id = u_data["employee_id"]
            existing = db.query(User).filter(
                (User.employee_id == emp_id) | (User.email == u_data["email"])
            ).first()

            pw_hash = get_password_hash(u_data["password"])

            if existing:
                print(f"Updating user: {emp_id} (Role: {u_data['role']})")
                existing.employee_id = emp_id
                existing.password_hash = pw_hash
                existing.role = u_data["role"]
                existing.full_name = u_data["full_name"]
                existing.account_status = "ACTIVE"
                existing.avatar_url = u_data["avatar_url"]
            else:
                print(f"Creating user: {emp_id} (Role: {u_data['role']})")
                new_user = User(
                    id=u_data["id"],
                    email=u_data["email"],
                    password_hash=pw_hash,
                    full_name=u_data["full_name"],
                    role=u_data["role"],
                    employee_id=emp_id,
                    account_status="ACTIVE",
                    mfa_enabled=False,
                    avatar_url=u_data["avatar_url"]
                )
                db.add(new_user)
            db.commit()

        # Also ensure guard SEC-G014 can be authenticated with 123 if needed
        guard = db.query(User).filter(User.employee_id == "SEC-G014").first()
        if guard:
            print("Ensuring SEC-G014 password is valid")
            # We keep guard123 or 123
            guard.password_hash = get_password_hash("123")
            db.commit()

        # Seed initial login audit records to demonstrate history across guards and admins
        now = datetime.now(timezone.utc)
        initial_logins = [
            {
                "actor_id": "user-guard-014",
                "actor_email": "vikram.singh@security.iimsambalpur.ac.in",
                "action": "AUTH_LOGIN_SUCCESS",
                "resource_type": "SESSION",
                "result": "SUCCESS",
                "ip_address": "172.22.7.45",
                "timestamp": now - timedelta(hours=3, minutes=15),
                "details": {
                    "employee_id": "SEC-G014",
                    "full_name": "Officer Ramesh Verma",
                    "role": "SECURITY_GUARD",
                    "user_type": "Guard",
                    "device_info": "GATEWISE Guard Mobile (Android Terminal Post 02)",
                    "gate_post": "Main Campus Gate · Post 02"
                }
            },
            {
                "actor_id": "user-admin-arnav",
                "actor_email": "arnav@gatewise.ai",
                "action": "AUTH_LOGIN_SUCCESS",
                "resource_type": "SESSION",
                "result": "SUCCESS",
                "ip_address": "172.22.7.12",
                "timestamp": now - timedelta(hours=2, minutes=40),
                "details": {
                    "employee_id": "arnav",
                    "full_name": "Arnav",
                    "role": "ADMIN",
                    "user_type": "Admin",
                    "device_info": "GATEWISE Admin Desktop (macOS Chrome)"
                }
            },
            {
                "actor_id": "user-admin-shreyam",
                "actor_email": "shreyam@gatewise.ai",
                "action": "AUTH_LOGIN_SUCCESS",
                "resource_type": "SESSION",
                "result": "SUCCESS",
                "ip_address": "172.22.7.18",
                "timestamp": now - timedelta(hours=1, minutes=50),
                "details": {
                    "employee_id": "shreyam",
                    "full_name": "Shreyam",
                    "role": "ADMIN",
                    "user_type": "Admin",
                    "device_info": "GATEWISE Admin Desktop (Windows Edge)"
                }
            },
            {
                "actor_id": "user-guard-014",
                "actor_email": "vikram.singh@security.iimsambalpur.ac.in",
                "action": "AUTH_LOGIN_SUCCESS",
                "resource_type": "SESSION",
                "result": "SUCCESS",
                "ip_address": "172.22.7.45",
                "timestamp": now - timedelta(minutes=45),
                "details": {
                    "employee_id": "SEC-G014",
                    "full_name": "Officer Ramesh Verma",
                    "role": "SECURITY_GUARD",
                    "user_type": "Guard",
                    "device_info": "GATEWISE Guard Mobile (Android Terminal Post 02)",
                    "gate_post": "Main Campus Gate · Post 02"
                }
            },
            {
                "actor_id": "user-super-pritam",
                "actor_email": "pritam@gatewise.ai",
                "action": "AUTH_LOGIN_SUCCESS",
                "resource_type": "SESSION",
                "result": "SUCCESS",
                "ip_address": "127.0.0.1",
                "timestamp": now - timedelta(minutes=10),
                "details": {
                    "employee_id": "pritam",
                    "full_name": "Pritam Biswas (Super Admin)",
                    "role": "SUPER_ADMIN",
                    "user_type": "Super Admin",
                    "device_info": "GATEWISE Admin Desktop (Brave Browser)"
                }
            }
        ]

        print("=== Seeding Initial Login Audit History ===")
        for log_data in initial_logins:
            audit = AuditLog(
                actor_id=log_data["actor_id"],
                actor_email=log_data["actor_email"],
                action=log_data["action"],
                resource_type=log_data["resource_type"],
                result=log_data["result"],
                ip_address=log_data["ip_address"],
                timestamp=log_data["timestamp"],
                details=log_data["details"]
            )
            db.add(audit)
        db.commit()
        print("Successfully seeded users and login records!")

    finally:
        db.close()

if __name__ == "__main__":
    seed_custom_accounts()
