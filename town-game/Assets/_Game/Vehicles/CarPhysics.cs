using System;
using UnityEngine;

namespace TownGame
{
    /// <summary>一辆车的全部手感参数。单位：米、秒、千克、牛。</summary>
    [Serializable]
    public class CarSettings
    {
        [Header("车身")]
        public float mass = 1200f;
        [Tooltip("重心，越低越不容易翻车")]
        public Vector3 centerOfMass = new Vector3(0f, 0.35f, 0f);

        [Header("动力")]
        [Tooltip("最高车速（米/秒），28 约等于 100 公里/小时")]
        public float maxSpeed = 28f;
        public float maxReverseSpeed = 8f;
        [Tooltip("起步加速度（米/秒²）")]
        public float acceleration = 8f;
        public float brakeDeceleration = 12f;
        [Tooltip("松开油门后的减速度")]
        public float coastDeceleration = 1.5f;

        [Header("转向")]
        public float lowSpeedSteerAngle = 34f;
        public float highSpeedSteerAngle = 8f;
        [Tooltip("方向盘每秒转动的角度")]
        public float steerSpeed = 140f;

        [Header("抓地力")]
        [Tooltip("越大越稳，越小越容易漂移")]
        public float frontGrip = 1.25f;
        public float rearGrip = 1.2f;
        [Tooltip("拉手刹时后轮的抓地力")]
        public float handbrakeGrip = 0.55f;
        [Tooltip("0 为过弯车身不侧倾，1 为真实侧倾")]
        [Range(0f, 1f)] public float bodyRoll = 0.3f;

        [Header("悬挂")]
        public float wheelRadius = 0.34f;
        public float suspensionLength = 0.35f;
        public float springStrength = 26000f;
        public float damper = 3500f;
    }

    /// <summary>车轮受力计算。只有纯数学，不依赖场景，便于单独测试。</summary>
    public static class CarPhysics
    {
        public struct Wheel
        {
            public bool isFront;
            public float compression;   // 悬挂压缩量（米）
            public Vector3 normal;      // 地面法线
            public Vector3 velocity;    // 接地点速度
            public Vector3 carForward;
            public Vector3 carRight;
        }

        public struct Controls
        {
            public float drive;         // 1 油门，-1 刹车或倒车
            public float steerAngle;    // 角度，向右为正
            public bool handbrake;
            public float forwardSpeed;  // 整车前进速度
        }

        public static float SteerLimit(CarSettings s, float speed) =>
            Mathf.Lerp(s.lowSpeedSteerAngle, s.highSpeedSteerAngle, Mathf.Sqrt(Mathf.Clamp01(Mathf.Abs(speed) / s.maxSpeed)));

        /// <summary>算出一个着地车轮的支撑力和轮胎摩擦力。</summary>
        public static void ComputeForces(CarSettings s, in Wheel w, in Controls c, float dt,
            out Vector3 support, out Vector3 friction)
        {
            float load = Mathf.Max(0f, w.compression * s.springStrength - Vector3.Dot(w.velocity, w.normal) * s.damper);
            support = w.normal * load;

            Vector3 forward = w.carForward;
            if (w.isFront)
            {
                float rad = c.steerAngle * Mathf.Deg2Rad;
                forward = w.carForward * Mathf.Cos(rad) + w.carRight * Mathf.Sin(rad);
            }
            forward = Vector3.ProjectOnPlane(forward, w.normal).normalized;
            Vector3 side = Vector3.Cross(w.normal, forward);

            float wheelMass = s.mass * 0.25f;
            float alongSpeed = Vector3.Dot(w.velocity, forward);
            float sideSpeed = Vector3.Dot(w.velocity, side);

            // 侧向：尽量抵消侧滑
            float sideForce = -sideSpeed * wheelMass * 0.7f / dt;
            float alongForce = AlongForce(s, w.isFront, c, alongSpeed, wheelMass, dt);

            // 摩擦圆：总摩擦力不超过抓地力上限，超过就打滑
            float grip = w.isFront ? s.frontGrip : c.handbrake ? s.handbrakeGrip : s.rearGrip;
            friction = Vector3.ClampMagnitude(forward * alongForce + side * sideForce, load * grip);
        }

        static float AlongForce(CarSettings s, bool isFront, in Controls c, float alongSpeed, float wheelMass, float dt)
        {
            // 减速力不会大到让车轮反向运动，所以车能停稳
            float Slow(float deceleration) =>
                Mathf.Clamp(-alongSpeed * wheelMass / dt, -deceleration * wheelMass, deceleration * wheelMass);

            if (c.handbrake && !isFront) return Slow(s.brakeDeceleration);

            bool braking = (c.drive < 0f && c.forwardSpeed > 0.5f) || (c.drive > 0f && c.forwardSpeed < -0.5f);
            if (braking) return Slow(s.brakeDeceleration * Mathf.Abs(c.drive));

            if (Mathf.Abs(c.drive) < 0.05f)
                return Slow(Mathf.Abs(c.forwardSpeed) < 0.5f ? s.brakeDeceleration : s.coastDeceleration);

            float limit = c.drive > 0f ? s.maxSpeed : s.maxReverseSpeed;
            float ratio = Mathf.Clamp01(Mathf.Abs(c.forwardSpeed) / limit);
            return c.drive * s.acceleration * wheelMass * (1f - ratio * ratio);
        }
    }
}
